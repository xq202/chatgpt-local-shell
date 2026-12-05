import { SYSTEM_PROMPT } from "../../shared/prompt.ts";

export { SYSTEM_PROMPT };

export type PermissionMode = "read-only" | "auto-edit" | "full-auto" | "off";
export type ContextLevel = "lite" | "balanced" | "deep";
export type OutputMode = "compact" | "standard" | "full";

export interface PillPosition {
  left: number;
  top: number;
}

export interface ExtensionConfig {
  serverUrl: string;
  token: string;
  cwd: string;
  permissionMode: PermissionMode;
  autoRun: boolean;
  autoRunReadOnly: boolean;
  autoSend: boolean;
  stopOnError: boolean;
  maxAutoRuns: number;
  contextLevel: ContextLevel;
  outputMode: OutputMode;
  pillPosition: PillPosition | null;
  pillCollapsed: boolean;
}

export const DEFAULT_CONFIG: ExtensionConfig = {
  serverUrl: "http://127.0.0.1:19888",
  token: "",
  cwd: "",
  permissionMode: "read-only", // "read-only" | "auto-edit" | "full-auto" | "off"
  autoRun: false,
  autoRunReadOnly: true,
  autoSend: true,
  stopOnError: false,
  maxAutoRuns: 10,
  contextLevel: "balanced",
  outputMode: "standard",
  pillPosition: null,
  pillCollapsed: false,
};

export const STEP_BUDGET_PRESETS = [5, 10, 20, 50] as const;

export const PERMISSION_MODES: ReadonlyArray<{
  value: PermissionMode;
  label: string;
  short: string;
}> = [
  { value: "read-only", label: "Mode: Read-Only", short: "Read-Only" },
  { value: "auto-edit", label: "Mode: Auto-Edit", short: "Auto-Edit" },
  { value: "full-auto", label: "Mode: Full-Auto", short: "Full-Auto" },
  { value: "off", label: "Mode: Manual", short: "Manual" },
];

export function getEffectivePermissionMode(cfg: Partial<ExtensionConfig>): PermissionMode {
  if (
    cfg.permissionMode &&
    (["read-only", "auto-edit", "full-auto", "off"] as const).includes(cfg.permissionMode)
  ) {
    return cfg.permissionMode;
  }
  if (cfg.autoRun) return "full-auto";
  if (cfg.autoRunReadOnly) return "read-only";
  return "off";
}

export function modeToLegacyFlags(mode: string): {
  permissionMode: PermissionMode;
  autoRun: boolean;
  autoRunReadOnly: boolean;
} {
  if (mode === "full-auto") {
    return { permissionMode: "full-auto", autoRun: true, autoRunReadOnly: true };
  }
  if (mode === "auto-edit") {
    return { permissionMode: "auto-edit", autoRun: false, autoRunReadOnly: true };
  }
  if (mode === "read-only") {
    return { permissionMode: "read-only", autoRun: false, autoRunReadOnly: true };
  }
  return { permissionMode: "off", autoRun: false, autoRunReadOnly: false };
}
