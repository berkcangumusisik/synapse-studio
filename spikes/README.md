# M0 technical spikes

Throwaway experiments that de-risk the Synapse Studio plan before any product code is written.
Nothing here ships. Each spike runs in a sandbox directory outside the repository.

Environment: macOS 27.3 (Apple Silicon), Node 24.14, Claude Code 2.1.273, codex-cli 0.177.4,
Electron 45.8.2, Xcode simctl (iOS 26.4 simulator), Android emulator (Pixel_7 AVD), ffmpeg with VideoToolbox.

| Spike | Question | Result |
|---|---|---|
| S1 | Can one long-lived `claude -p` process take stream-json input, route permissions to our MCP tool and keep a multi-turn session? | **Verified** |
| S2 | Can `codex app-server` over stdio run a turn with the user's cached login and let us accept/decline file changes by path? | **Verified** |
| S3 | Can Electron record only a preview webContents (not the screen), with pause/resume, to a phone-compatible H.264 MP4? | **Verified, with one caveat** |
| S4 | Can iOS Simulator recording support pause/resume? | **Verified via segments** |
| S5 | Can the Android emulator be recorded to H.264 MP4 with pause/resume? | **Partially verified** (recording works; pause/join not proven) |
| S6 | Can a `PreToolUse` hook confine Claude's writes to a task's file scope? | **Verified** (Write tool only) |
| S7 | Can Claude's permissions and hooks be answered over its own stdio, even against hostile project settings? | **Verified** |

## S1: Claude Code headless (`s1-claude/`)

`driver.mjs` starts `claude -p --input-format stream-json --output-format stream-json --verbose
--permission-prompt-tool mcp__synapse__approve --mcp-config … --strict-mcp-config --settings …`
and sends two user turns over stdin in the same process. `approval-mcp.mjs` is a dependency-free
MCP stdio server; `scope-hook.mjs` is the PreToolUse hook for S6.

First run: both turns returned `result` with `subtype: "success"` but `is_error: true`
("OAuth session expired"), exit code 1. Two causes were found:
- The CLI session had really expired; the user signed in again through the official CLI.
- The spike inherited the host process environment (it runs inside the Claude desktop app), including
  `ANTHROPIC_BASE_URL` and host auth flags. Those changed how the child CLI authenticated.

Second run, with an **allowlisted environment** (HOME, PATH, USER, LOGNAME, SHELL, LANG, TMPDIR only):
- Exit code 0, 7.0 s wall time, two turns in one process with one `session_id`.
- `allowed/a.txt` was written: the hook passed it, then our MCP permission tool allowed it.
- `forbidden/b.txt` was denied by the PreToolUse hook **before** any permission prompt (the
  approval log has no entry for it) and reported in `permission_denials`. The model did not retry.
- `result` events carry usage (input, output, cache read/write) and `total_cost_usd`. On a
  subscription this is an API-equivalent estimate, not a charge; it is cumulative per session.
- A `rate_limit_event` is emitted: subscription limit status can be shown.
- The alias `haiku` resolved to `claude-haiku-4-5-20251001`: show the resolved model from `system:init`.

Implications:
- **Spawn agent CLIs with an allowlisted environment, never the parent's.** Applies to Codex too.
- Do not trust `subtype` alone; check `is_error` and the exit code.
- Detect "signed out / expired" (`claude auth status` reports `loggedIn`) and ask the user to sign
  in through the official CLI. Synapse never handles credentials.
- Not covered: writes through `Bash` (shell redirection). Bash was not pre-allowed, so it would go
  to the permission tool, which has no file path for a shell command. Same gap as Codex commands.

## S7: Claude stdio control protocol (`s7-claude-stdio/`)

Flags: `--permission-prompts host --permission-prompt-tool stdio --setting-sources project --strict-mcp-config`.
The driver sends an SDK-style `control_request` `initialize` registering a `PreToolUse` hook callback,
then answers `hook_callback` and `can_use_tool` requests on stdin. No MCP server or hook script needed.

The sandbox contained a hostile `.claude/settings.json` that pre-allowed Write, Edit and Bash and set
`bypassPermissions`. Observed:
- The CLI ignored those allow rules because the folder was not trusted (stderr says so). In a repository
  the user has trusted interactively, they would apply, so the hook must decide every write.
- Hook `allow` → `allowed/a.txt` written. Hook `deny` → `forbidden/b.txt` not written. Bash
  (`echo y > forbidden/c.txt`) denied by the hook → not written.
- WebFetch reached the host as `can_use_tool` and was denied.
- `rate_limit_event.rate_limit_info` carries `status`, `rateLimitType` (`five_hour`, `seven_day`, …,
  `overage`), `utilization`, `resetsAt`, per-window `unifiedWindows`, plus `overageStatus` /
  `isUsingOverage` (read from the CLI's schema). This allows a limits panel and a hard stop before
  any paid overage.
- Billing check: `claude auth status` → `authMethod: "claude.ai"`, `subscriptionType: "max"`;
  `system:init` → `apiKeySource: "none"`.

## S2: Codex app-server (`s2-codex/`)

`driver.mjs` speaks JSON-RPC over stdio: `initialize` → `initialized` → `account/read` →
`account/rateLimits/read` → `thread/start` (`approvalPolicy: "untrusted"`, `sandbox: "read-only"`,
`ephemeral: true`) → `turn/start`.

Observed (12.7 s wall time):
- Uses the cached ChatGPT login from `~/.codex` (`account.type = "chatgpt"`); no token touched by us.
- Two `item/fileChange/requestApproval` server requests. **They carry no paths**: the paths come
  from the matching `item/started` item (`fileChange.changes[].path`), correlated by `itemId`.
- In-scope change accepted → `allowed/a.txt` written. Out-of-scope change declined → not written,
  and the agent did not retry.
- `thread/tokenUsage/updated` gives input, cached-input, output and reasoning tokens plus context window.
- `account/rateLimits/read` exposes primary/secondary windows and credits: real usage can be shown.
- The user's global Codex config was loaded (6 MCP servers started, skills loaded). Synapse must
  decide explicitly which user config it inherits, and show it.
- Generate protocol types per installed version with `codex app-server generate-ts`.
- Usage of this run on the user's plan: ~43.7k input tokens (~40.5k cached), 122 output tokens.

Gaps that matter for per-file ownership (M3):
- Only `apply_patch` file changes were exercised. `item/commandExecution/requestApproval` carries a
  command, not paths, so shell-based writes cannot be scoped per file from the approval alone.
  Options: decline all write-capable commands, or keep the sandbox read-only and detect writes with
  the file watcher.
- With `sandbox: "read-only"`, an approved patch still wrote the file. Synapse's approval handler is
  therefore the only guard for patches.
- The spike compares raw path prefixes. Production must canonicalise with realpath first: on macOS
  `/tmp` is a symlink to `/private/tmp`, and symlinks inside a repository can escape a scope.

## S3: Electron isolated preview recording (`s3-electron/`)

`main.cjs` serves a page on 127.0.0.1, opens it in a sandboxed preview window, puts an
always-on-top **red** window over it, then records with `getDisplayMedia` where
`session.setDisplayMediaRequestHandler` returns `preview.webContents.mainFrame` (frame capture,
not screen capture). While recording is paused the page turns **green**.

Observed:
- Frame analysis on both the first (avc1) output and the final transcoded file (32 frames sampled):
  zero red pixels and zero green pixels. The overlay window and the paused interval are absent.
  Turkish text (İ, ı) renders correctly.
- Aspect ratio preserved, but size is not fixed: the avc1 run came out at 780×1624 (the content area
  at 2×), the VP9 run at 942×1964 (scaled to the screen height). M6 must set explicit capture size.
- `MediaRecorder` pause/resume works natively; output length 4.0 s for 4 s of recording.
- Caveat: direct `video/mp4;codecs=avc1` from MediaRecorder decoded with macroblock errors and visible
  artifacts. Recording `video/webm;codecs=vp9` at a high bitrate and transcoding with
  `h264_videotoolbox` (High profile, `+faststart`) produced a clean file with no decode errors.
- `getDisplayMedia` needs a secure context: the recorder page must be served from localhost, not `data:`.
- Track settings report the screen size, not the frame size: set explicit capture constraints.

## S4: iOS Simulator (`s4-simctl/`)

- `simctl io <udid> recordVideo --codec=h264` confirmed (flag spelling verified with `simctl io help`).
- No pause: two segments recorded (light mode, then dark mode after a change made while "paused"),
  joined with ffmpeg concat + VideoToolbox. Luma check: segment 1 bright, segment 2 dark, the
  transition itself is absent.
- Each segment lost ~0.6–0.9 s at start-up: resume is not instant. The UI should show
  "recording starts…" until the first frame arrives.

## S5: Android emulator (`s5-android/`)

- `adb shell screenrecord` produces H.264 (Constrained Baseline) MP4 but emits frames only when the
  screen changes: a static 3 s segment came out as 0.39 s. Padding each segment to its wall-clock
  length (`tpad=stop_mode=clone`) fixes this.
- The emulator's own recorder (`adb emu screenrecord start --time-limit N <host path>`) writes
  VP9 WebM directly on the host with correct wall-clock duration (includes an audio track to drop).
  Preferred for the emulator; `adb shell screenrecord` remains the option for physical devices.
- Not proven yet (moved to M6): the joined file was only 2.67 s and its second luma sample did not
  print; the `tpad` fix was checked on one segment for duration only and never re-joined; the
  emulator WebM recorder was checked for codec and duration only, without a pause test.

## Decisions this supports

1. Video pipeline: capture in each platform's native form, then one normalisation step to H.264
   High / yuv420p / 30 fps / `+faststart` via VideoToolbox. Ship an LGPL ffmpeg build without
   libx264, or replace ffmpeg with a small AVFoundation helper on macOS (to evaluate in M6).
2. Pause/resume: native in Electron; segment + join for the iOS Simulator; Android still to prove.
3. Both agents are viable over stdio with the user's own sign-in: Claude via `claude -p` stream-json
   plus a permission MCP tool and PreToolUse hooks, Codex via `codex app-server`.

## Cleanup

The spikes started an iOS Simulator, an Android emulator and the adb server; all were stopped afterwards.
Outputs were written to a scratch directory outside the repository.
