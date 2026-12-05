import * as fs from "node:fs";
import * as path from "node:path";
import { ALLOWED_ROOT, atomicWrite, resolveTargetPath } from "./path-guard.ts";

export const BACKUP_ROOT = path.join(ALLOWED_ROOT, ".cls-backups");
export const MAX_BACKUPS_PER_FILE = 15;

export interface BackupMeta {
  id: string;
  targetPath: string;
  existed: boolean;
  timestamp: string;
  operation: string;
}

export function getBackupDirForFile(filePath: string): string {
  const rel = path.relative(ALLOWED_ROOT, filePath);
  const safeSlug = rel.replace(/[^a-zA-Z0-9._-]/g, "_") || "root-file";
  return path.join(BACKUP_ROOT, safeSlug);
}

export function recordTurnCheckpointEntry(entry: {
  snapshotId: string;
  targetPath: string;
  existed: boolean;
  operation: string;
  timestamp: string;
}): void {
  const sessionId = (process.env.CLS_SESSION_ID || "").trim();
  const executionId = (process.env.CLS_EXECUTION_ID || "").trim();
  if (!sessionId) return;

  try {
    const safeSessionSlug = sessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
    const turnDir = path.join(BACKUP_ROOT, "_turns", safeSessionSlug);
    fs.mkdirSync(turnDir, { recursive: true });
    const logFile = path.join(turnDir, "journal.jsonl");
    const record = {
      sessionId,
      executionId: executionId || `exec-${Date.now()}`,
      ...entry,
    };
    fs.appendFileSync(logFile, JSON.stringify(record) + "\n", "utf-8");
  } catch {}
}

export function saveSnapshot(filePath: string, operation: string): string {
  const dir = getBackupDirForFile(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const id = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  const existed = fs.existsSync(filePath);
  const timestamp = new Date().toISOString();
  const meta: BackupMeta = {
    id,
    targetPath: filePath,
    existed,
    timestamp,
    operation,
  };
  fs.writeFileSync(path.join(dir, `${id}.meta.json`), JSON.stringify(meta, null, 2), "utf-8");
  if (existed) {
    fs.copyFileSync(filePath, path.join(dir, `${id}.bak`));
  }
  recordTurnCheckpointEntry({
    snapshotId: id,
    targetPath: filePath,
    existed,
    operation,
    timestamp,
  });

  // Prune older snapshots beyond MAX_BACKUPS_PER_FILE
  try {
    const metas = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".meta.json"))
      .sort();
    while (metas.length > MAX_BACKUPS_PER_FILE) {
      const oldest = metas.shift()!;
      const oldId = oldest.replace(/\.meta\.json$/, "");
      try { fs.unlinkSync(path.join(dir, oldest)); } catch {}
      try { fs.unlinkSync(path.join(dir, `${oldId}.bak`)); } catch {}
    }
  } catch {}

  return id;
}

export function cmdHistory(args: string[]): void {
  const fileArg = args[0];
  if (!fileArg) {
    throw new Error("Usage: cls-file history <path>");
  }
  const filePath = resolveTargetPath(fileArg, false);
  const dir = getBackupDirForFile(filePath);
  if (!fs.existsSync(dir)) {
    console.log(`No snapshots found for ${fileArg}`);
    return;
  }
  const metas = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".meta.json"))
    .sort()
    .reverse();

  if (metas.length === 0) {
    console.log(`No snapshots found for ${fileArg}`);
    return;
  }

  console.log(`Snapshots for ${path.relative(process.cwd(), filePath) || fileArg}:`);
  for (let i = 0; i < metas.length; i++) {
    const meta: BackupMeta = JSON.parse(fs.readFileSync(path.join(dir, metas[i]), "utf-8"));
    const tag = i === 0 ? " (latest)" : "";
    const state = meta.existed ? "modified" : "created-new";
    console.log(`  [${i + 1}] ${meta.id} · ${meta.timestamp} · ${meta.operation} (${state})${tag}`);
  }
}

export function cmdUndo(args: string[]): void {
  const fileArg = args[0];
  const targetId = args[1];
  if (!fileArg) {
    throw new Error("Usage: cls-file undo <path> [snapshotId]");
  }
  const filePath = resolveTargetPath(fileArg, false);
  const dir = getBackupDirForFile(filePath);
  if (!fs.existsSync(dir)) {
    throw new Error(`No backup snapshots available for ${fileArg}`);
  }

  const metas = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".meta.json"))
    .sort();

  if (metas.length === 0) {
    throw new Error(`No backup snapshots available for ${fileArg}`);
  }

  const chosenMetaFile = targetId
    ? metas.find((m) => m.startsWith(targetId))
    : metas[metas.length - 1];

  if (!chosenMetaFile) {
    throw new Error(`Snapshot "${targetId}" not found for ${fileArg}`);
  }

  const meta: BackupMeta = JSON.parse(fs.readFileSync(path.join(dir, chosenMetaFile), "utf-8"));
  const bakFile = path.join(dir, `${meta.id}.bak`);
  const relDisplay = path.relative(process.cwd(), filePath) || fileArg;

  if (!meta.existed) {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    console.log(`Reverted ${relDisplay} (removed newly created file from snapshot ${meta.id})`);
  } else {
    if (!fs.existsSync(bakFile)) {
      throw new Error(`Backup payload missing for snapshot ${meta.id}`);
    }
    const content = fs.readFileSync(bakFile, "utf-8");
    atomicWrite(filePath, content);
    console.log(`Restored ${relDisplay} to snapshot ${meta.id} (${meta.timestamp})`);
  }

  // Remove consumed snapshot (and any newer ones if rolling back to an older id)
  const chosenIdx = metas.indexOf(chosenMetaFile);
  for (let i = chosenIdx; i < metas.length; i++) {
    const id = metas[i].replace(/\.meta\.json$/, "");
    try { fs.unlinkSync(path.join(dir, metas[i])); } catch {}
    try { fs.unlinkSync(path.join(dir, `${id}.bak`)); } catch {}
  }
}
