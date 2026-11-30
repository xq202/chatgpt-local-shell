# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-11-30

First public release. Bridge ChatGPT, Google Gemini, and DeepSeek Web with a local
Bun-powered shell runner via a Chrome Extension (Manifest V3) and a token-protected
HTTP server, enabling agentic terminal workflows with strict guardrails.

### Added

#### Context Manager (v1.4.0 highlight)
- **Tiered context levels** (`lite`, `balanced`, `deep`) for `GET /context` — configurable via popup or `?level=` query parameter.
- **Output compaction modes** (`compact` 1.500 chars, `standard` 32.000 chars, `full` 120.000 chars) via `outputMode` body field or `X-Output-Mode` header on `POST /exec`; overflow persisted to `.cls-logs/<executionId>.stdout.log`.
- **Session Handover** (`GET`/`POST /handover`): generate a portable `handoverPrompt` combining Git branch/status/diff, session-edited files (from `journal.jsonl`), and the last 8 commands; persisted to `.cls-handover.json` and auto-copied to clipboard from the floating pill.
- **Context Stats** (`Ctx ~Nt` badge) on the floating pill for transparency about characters/tokens sent per turn.

#### Runner Server (`server.ts`)
- Web Dashboard served at `/` for live status, configuration, command history, and interactive command testing.
- Endpoints: `/health`, `/info`, `/exec`, `/cancel`, `/history`, `/session`, `/checkpoint`, `/checkpoint/rollback`, `/context`, `/handover`.
- Persistent per-session working directory (`cwd`) keyed by `X-Session-Id`; `cd` carries across turns.
- Safe guardrails blocking destructive patterns (`rm -rf /`, `mkfs`, fork bombs, etc.).
- Bearer token authentication with constant-time comparison (`crypto.timingSafeEqual`); token stored at `~/.chatgpt-local-shell/token` (mode `0600`).
- `ALLOWED_ROOT` sandbox with `fs.realpathSync` path-traversal protection.
- Smart output truncation with full-log persistence and `cls-file read` hint.
- Interactive TTY guard and long-running process cancellation (`POST /cancel`).

#### `cls-file` CLI
- Atomic file operations: `outline`, `read`, `search`, `patch`, `multi-patch`, `replace-lines`, `write`, `append`, `history`, `undo`.
- Automatic per-file snapshot to `.cls-backups` and per-turn checkpoint grouping.
- **Post-Edit Diagnostics**: JSON, JS/TS/JSX/TSX (via `Bun.Transpiler` + `tsc --noEmit`), and Python (`py_compile`) checks emitted automatically after every write/patch operation.

#### Chrome Extension (Manifest V3)
- Content scripts for `chatgpt.com`, `gemini.google.com`, and `chat.deepseek.com`.
- **Three permission tiers**: `Read-Only` (default), `Auto-Edit`, `Full-Auto`.
- **Autonomous step counter** (`Step X/Max`, default 10; quick presets `5 / 10 / 20 / 50`).
- **`Undo (N)`** floating-pill button to rollback the last Turn Checkpoint.
- Draggable floating pill with Online/Offline status, tier selector, Step counter, Undo, Copy Prompt + Context, and Web Dashboard launcher.
- Multi-language code block recognition: `shell-exec`, `bash`, `sh`, `zsh`, `shell`, `terminal`, `console`.
- Platform-aware send-button discovery for ChatGPT, Gemini, and DeepSeek composers.

### Changed
- Default launch root and system prompt refined for single-block-per-turn workflow.
- `stopOnError` in `Auto-Edit`/`Full-Auto` modes now uses `isAutoModeActive`.

### Security
- Path traversal blocked via `fs.realpathSync` against `ALLOWED_ROOT`.
- Timing-attack-resistant token comparison.
- Dangerous command detection and blocking.

### Tests
- 19 integration tests covering auth, CORS, session persistence, `cls-file` operations, post-edit diagnostics, output truncation, turn checkpoint/rollback, and Context Manager endpoints.

## [Unreleased]

_(no unreleased changes yet)_

[1.4.0]: https://github.com/trinhxuanquang/chatgpt-local-shell/releases/tag/v1.4.0
