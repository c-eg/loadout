# Electron + Vue 3 Desktop App for v1

**loadout** targets both technical and non-technical users across Windows, macOS, and Linux, so v1 is an installable desktop GUI application built with Electron, Vue 3, and TypeScript—explicitly deferring a CLI. Core skill-management logic will be kept decoupled from the Electron/Vue UI layer in framework-agnostic TypeScript so a CLI can be added later as a thin wrapper if needed.

## Considered Options

- **CLI-first**: Rejected for v1 because terminal workflows, `PATH` configuration, and local `git` setup are major barriers for non-technical users.
- **Tauri v2 (Rust + TypeScript)**: Rejected despite smaller installer size and lower idle memory, because a single TypeScript codebase across UI and filesystem/network logic reduces v1 complexity and avoids cross-platform WebView differences (WebView2 / WebKit / WebKitGTK).
- **Electron + React**: Rejected in favor of Vue 3 because the author has deep Vue + TypeScript experience and Electron's renderer imposes no robustness trade-off between Vue and React.

## Consequences

- Larger installer footprint than Tauri, offset by consistent Chromium rendering across all three OSes and faster single-language iteration.
- Because non-technical users cannot be assumed to have developer tooling installed, fetching and placing skills must work without requiring a terminal or pre-installed CLI tools unless explicitly decided otherwise.
