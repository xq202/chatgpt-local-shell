export interface ActiveProcess {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  proc: any;
  timer: any;
  killTimer?: any;
}

export interface SessionState {
  id: string;
  cwd: string;
  updatedAt: number;
  commandCount: number;
}

export interface ExecutionRecord {
  id: string;
  sessionId?: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  durationMs: number;
  timestamp: string;
  ok: boolean;
}

export const sessions = new Map<string, SessionState>();
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const SESSION_CWD_MARKER_PREFIX = "__CLS_SESSION_CWD_";

export function sanitizeSessionId(raw?: string | null): string {
  const cleaned = String(raw || "").trim().replace(/[^a-zA-Z0-9._:-]/g, "");
  return cleaned.slice(0, 128);
}

export function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

export function getSession(sessionId?: string | null): SessionState | null {
  const id = sanitizeSessionId(sessionId);
  if (!id) return null;
  pruneExpiredSessions();
  return sessions.get(id) || null;
}

export function setSessionCwd(sessionId: string, cwd: string): SessionState {
  const existing = sessions.get(sessionId);
  const next: SessionState = {
    id: sessionId,
    cwd,
    updatedAt: Date.now(),
    commandCount: (existing?.commandCount || 0) + 1,
  };
  sessions.set(sessionId, next);
  return next;
}

export const activeProcesses = new Map<string, ActiveProcess>();
export const recentExecutions: ExecutionRecord[] = [];

export function recordExecution(entry: ExecutionRecord): void {
  recentExecutions.unshift(entry);
  if (recentExecutions.length > 50) {
    recentExecutions.pop();
  }
}
