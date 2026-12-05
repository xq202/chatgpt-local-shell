# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.5] - 2026-12-05

### Security
- **Child environment token stripping & `Content-Type` enforcement**: Stripped `SHELL_RUNNER_TOKEN` and `CLS_STATE_DIR` from `Bun.spawn` child environments in `src/server/routes/exec.ts`, and required `application/json` (`415 Unsupported Media Type`) on `POST /exec` and `POST /cancel`.
- **Hardened server shell guards & config**: Fixed single-quote literal backslash and double-quote escape handling in `src/server/guards.ts`, fixed `git` global value-flag subcommand detection (`-C`, `-c`, `--git-dir`, etc.), expanded `DANGEROUS_PATTERNS` (`rm -rf ~`, `rm -rf /*`, `--no-preserve-root`, split `-r -f`), scoped `hasExplicitStdin` and `precededByPipe` checks per segment, added TTY guards for DB shells (`sqlite3`, `psql`, `mysql`), container `-it` sessions (`docker`, `podman`, `kubectl`), and REPL flags (`python -q`, `node -q`, `php -a`), validated `PORT` via `resolvePort()`, tightened `0o600` on existing token files, and tracked `pendingKillTimers` cleanup across `/cancel` and process exit.

### Fixed
- **Robust DOM pruning (`src/extension/content/pruning.ts`)**: Replaced length-only `virtualizationKey` with DOM node UID (`WeakMap`) + semantic turn ID signature, added `isTurnProtectedFromPruning()` (viewport margin, focus, selection, hover, and actively running command protection), paused pruning while scrolling upward to read history (`readingHistoryMode` + `PRUNE_SCROLL_IDLE_MS`), triggered automatic re-checks on streaming finish and SPA/session route changes, ensured idempotent `Mở lại` restoration with auto-run guard flags, and unified `getConversationChars()` accounting across pruned outer containers (`article` on ChatGPT, `.conversation-container` on Gemini).
- **Tests**: Added `tests/server-guards.test.ts`, HTTP security regression tests in `tests/server-core.test.ts`, and 8 `happy-dom` DOM pruning matrix tests in `tests/extension-pruning.test.ts` (52/52 passing).

## [1.6.4] - 2026-12-05

### Changed
- **Modularized `scripts/cls-file`**: Split monolithic CLI into thin dispatcher plus `src/shared/paths.ts` and `src/cls-file/` (`path-guard.ts`, `snapshots.ts`, `diagnostics.ts`, `read-search.ts`, `edit-ops.ts`).
- **Modularized `server.ts`**: Split monolithic server into thin 15-line entry point plus `src/shared/prompt.ts` and `src/server/` (`config.ts`, `security.ts`, `guards.ts`, `sessions.ts`, `output.ts`, `context.ts`, `dashboard.ts`, `router.ts`, `routes/checkpoint.ts`, `routes/exec.ts`).
- **TypeScript ESM Extension Build (`bun run build:ext`)**: Migrated `extension/` scripts into typed modules under `src/extension/` (`shared/config.ts`, `background.ts`, `popup.ts`, and 11 DAG modules under `src/extension/content/`), extracted `extension/popup.css`, consolidated 7-platform selector maps in `platforms.ts`, and added `scripts/build-extension.ts` to emit classic MV3 bundles (`extension/content.js`, `extension/popup.js`, `extension/background.js`).
- **Domain-split Test Suite & Docs**: Split tests into `tests/helpers/test-server.ts` (dynamic-port isolation), `tests/server-core.test.ts`, `tests/server-session-context.test.ts`, `tests/cls-file.test.ts`, and `tests/extension-permissions.test.ts` (direct TS import); updated `tsconfig.json`, `AGENTS.md`, and `README.md`.

## [1.6.3] - 2026-12-05

### Added
- **Z.ai (`chat.z.ai`) & Ptero (`ptero.pro`) platform support**: Added platform detection, composer/send/streaming/code-block adapters, `zai:<id>` & `ptero:<id>` session ID tracking, and Ptero turn/context extraction across `extension/content.js`, `extension/manifest.json`, and `extension/popup.html`.
- **Collapsible floating pill (`#cls-floating-pill`)**: Added a collapse/expand toggle button (`▾` / `▸`) to minimize the floating toolbar into a compact status badge (`pillDot` + expand button) so it does not obstruct chat content, persisting `pillCollapsed` state in `chrome.storage.local` and clamping right-edge coordinates when expanded.
- **Automated test coverage**: Added `extension.test.ts` (7 test suites covering `extension/content.js` permission classification & heredoc/quote/git/sed guards) and expanded `server.test.ts` with 4 regression tests (35/35 total passing).

### Performance
- **DOM pruning for older conversation turns**: Replaced older offscreen turns beyond the unified 4/8 tail window with lightweight `.cls-pruned-placeholder` bars featuring a one-click restore button (`Mở lại`), while narrowing incremental code-block scans to the final 2 turns.

### Fixed
- **Multi-layer auto-run deduplication**: Added content-snapshot fallback tracking keys (`snap:`) for Z.ai/Ptero, scroll-virtualization & historical mount suppression, streaming-aware route-change handling, Ptero send-button interaction tracking, and recovery when `no-shell` skips happen before Z.ai DOM remounts.
- **Header-trusted language detection for Z.ai & Ptero**: Read explicit code block language headers and guarded fallback shell detection against multi-line programming constructs so example code blocks are not misclassified as `shell-exec`.
- **`cls-file` edge cases**: Replaced `ALLOWED_ROOT + path.sep` prefix checks with `path.relative`-based `isPathInsideRoot()` (fixing `ALLOWED_ROOT="/"`), skipped `.cls-logs` in `cls-file search`, and guarded against broken/escaping/cyclic symlinks via `lstatSync`.
- **`POST /checkpoint/rollback` missing parent directory handling**: Handled `ENOENT` when a checkpointed file's parent directory was removed before rollback (safely skipping already-removed new files and recreating verified in-root directories before restoring backups).
- **Popup directory limit label & `AGENTS.md` cleanup**: Updated directory truncation notice in `extension/popup.js` to display actual returned count (`250` instead of hardcoded `100`) and removed leaked shell wrapper lines from `AGENTS.md`.

### Security
- **Hardened extension permission classifier (`extension/content.js`)**: Blocked `$(...)` and backtick command substitution inside double quotes, replaced regex heredoc stripping with line-aware `stripHeredocBodies()` (preserving header trailing commands and rejecting unquoted heredocs containing command substitution), restricted `git` read-only global/subcommand flags (blocking `-c`, `--config-env`, `--exec-path`, `--output`, `--ext-diff`, `--open-files-in-pager`), and restricted read-only `sed` to safe quiet print/quit expressions (`-n`).
- **Hardened Web Dashboard & CORS (`server.ts`)**: Removed CORS headers from `GET /` and `GET /index.html` (preventing cross-origin reads of HTML embedding `AUTH_TOKEN`), added `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`, escaped `HOST`/`ALLOWED_ROOT` with `escapeHtml()`, serialized `AUTH_TOKEN` via `JSON.stringify`, tightened localhost origin prefix checks, stopped emitting fallback `Access-Control-Allow-Origin` for unknown origins, and added `X-Output-Mode` + all 7 supported web origins to API CORS allowlist.

### Changed
- Bumped version to `1.6.3` across `package.json`, `server.ts`, `extension/manifest.json`, `extension/popup.html`, `README.md`, and `server.test.ts`; synced Dashboard `copyPrompt()` with the latest `SYSTEM_PROMPT`.
- Refactored platform detection/labels in `extension/content.js` into lookup maps and expanded `tsconfig.json` `include` to typecheck `server.test.ts`, `extension.test.ts`, and `scripts/setup.ts`.

## [1.6.2] - 2026-12-01

### Performance
- **Offscreen turn virtualization & auto-collapse**: Applied `content-visibility: auto` (`.cls-offscreen-turn`) to conversation turns older than the latest 4 messages and automatically collapsed older `.cls-output-wrapper` blocks to eliminate layout/paint lag in long threads.
- **Incremental DOM scan & linear `Ctx` calculation**: Restricted `scanAndMaybeAutoRun` updates to unattached code blocks (`:not([data-cls-attached="1"])`), refactored `getConversationChars()` to linear $O(n)$ traversal, and throttled context stats refreshes to 2.5s.

### Fixed
- **Prevent duplicate `[Local Shell Result]` submissions**: Added single-click/single-Enter submission locks (`sendClicked` / `enterSubmitted`) and 60-second `executionId` deduplication in `insertTextAndSend` so slow UI responses never re-submit the same output.

### Security
- **`cls-file` path boundary enforcement**: Walk up to the nearest existing ancestor and verify `fs.realpathSync` against `ALLOWED_ROOT` before creating parent directories (`fs.mkdirSync`), plus `lstatSync` symlink checks on target paths.
- **`/checkpoint/rollback` symlink guard**: Validate that rollback targets do not resolve outside `ALLOWED_ROOT` and refuse symlink targets (`fs.lstatSync().isSymbolicLink()`).
- **Hide host path on public `/health`**: Removed `allowedRoot` from the unauthenticated `GET /health` response; updated `extension/content.js` to read `allowedRoot` from the Bearer-authenticated `GET /info` endpoint.
- **Documentation & tests**: Documented `Security Model & Limitations` in `README.md` and added regression tests in `server.test.ts`.

## [1.6.1] - 2026-11-30

### Fixed
- **Extension `MutationObserver` & `Ctx` pill loop**: Replaced `innerText` with `textContent` in `getConversationChars()`, throttled context stats recalculation to 1.2s, skipped redundant DOM writes, and ignored mutations originating from extension UI nodes (`#cls-floating-pill`, `.cls-bar`, `.cls-output-wrapper`, `.cls-root-popover`).
- **Gemini auto-forward & editor injection**: Lowered auto-run settle/recheck delays (`650ms` / `350ms`), removed `.loading` / `mat-progress-spinner` false-positive stream checks inside `model-response`, added `shell-exec` block detection retries, and improved Quill `.ql-editor` paragraph insertion.

## [1.6.0] - 2026-11-30

### Added
- **Microsoft Copilot support** (`https://copilot.com/chat/` & `https://copilot.microsoft.com/`): content script, permission tiers, step counter, Undo, and Session Handover now work on Copilot alongside ChatGPT, Gemini, DeepSeek, and Qwen.
  - Platform detection (`copilot.com` / `copilot.microsoft.com`) + `copilot:<chat-id>` session ID from `/chat/<id>` URLs.
  - Composer selectors: `textarea#userInput`, `textarea[data-testid="composer-input"]`, `div[contenteditable="true"][role="textbox"]`.
  - Send selectors: `button[data-testid="submit-button"]`, `button[data-testid="send-button"]`, `button[aria-label*="Submit|Send|Gửi"]`, plus rightmost icon-only composer fallback.
  - Streaming detection: `button[data-testid*="stop"]`, `button[aria-label*="Stop|Dừng|Ngừng"]`, `aria-busy="true"`, and composer stop-square detection.
  - Assistant message extraction (`[data-content="ai-message"]`, `[data-testid="ai-message"]`, `[data-author="bot"]`) and code-block language header parsing.

### Changed
- Bumped `VERSION` (server), `package.json`, `extension/manifest.json`, `extension/popup.html` to `1.6.0`.
- Extension name/description/default_title and README/AGENTS updated to include Copilot.

## [1.5.0] - 2026-11-30

### Added
- **Qwen Chat support** (`https://chat.qwen.ai`): content script, permission tiers, step counter, Undo, and Session Handover now work on Qwen Chat alongside ChatGPT, Gemini, and DeepSeek.
  - Platform detection + `qwen:<chat-uuid>` session ID from `/c/<uuid>` URLs.
  - Composer selectors: `textarea.message-input-textarea`, `#chat-input`.
  - Send selectors: `#send-message-button`, `.message-input-right-button-send`.
  - Streaming detection: `i.icon-StopIcon`, `button.stop-button`, `aria-label*="Stop|Dừng|停止"`.
  - Assistant message extraction from Qwen DOM; code-block language header parsing.

### Changed
- Bumped `VERSION` (server), `package.json`, `extension/manifest.json`, `extension/popup.html` to `1.5.0`.
- Extension name/description/default_title and README/AGENTS updated to include Qwen.

### Fixed
- `buildDirectoryTree` now skips `.cls-logs/` (runtime log dir) so it no longer crowds out project files in `/context` output.

## [1.4.0] - 2026-11-30

First public release. Bridge ChatGPT, Google Gemini, and DeepSeek Web with a local
Bun-powered shell runner via a Chrome Extension (Manifest V3) and a token-protected
HTTP server, enabling agentic terminal workflows with strict guardrails.

### Added

#### Context Manager (v1.4.0 highlight)
- **Tiered context levels** (`lite`, `balanced`, `deep`) for `GET /context` — configurable via popup or `?level=` query parameter.
- **Output compaction modes** (`compact` 1.500 chars, `standard` 32.000 chars, `full` 120.000 chars) via `outputMode` body field or `X-Output-Mode` header on `POST /exec`; overflow persisted to `.cls-logs/<executionId>.stdout.log`.
- **Session Handover** (`GET`/`POST /handover`): generate a portable `handoverPrompt` combining Git branch/status/diff, session-edited files (from `journal.jsonl`), and the last 8 commands; persisted to `.cls-handover.json` and auto-copied to clipboard from the floating pill.
- **Context Stats** (`Ctx ~Xk` badge, defaulting to `Ctx 0k`) on the floating pill showing the estimated cumulative `k` tokens across the active conversation thread in real time.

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

[Unreleased]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.5...HEAD
[1.6.5]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.4...v1.6.5
[1.6.4]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.3...v1.6.4
[1.6.3]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.2...v1.6.3
[1.6.2]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/xq202/chatgpt-local-shell/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/xq202/chatgpt-local-shell/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/xq202/chatgpt-local-shell/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/xq202/chatgpt-local-shell/releases/tag/v1.4.0
