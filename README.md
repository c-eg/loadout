# loadout

A desktop app (Windows, macOS, Linux) for installing and managing AI **Skills** across the AI tools on your computer. See [`GLOSSARY.md`](GLOSSARY.md) for the domain language and [`docs/adr/`](docs/adr/) for architecture decisions.

## Development

Requires Node.js 24 and pnpm 10.

```sh
pnpm install
pnpm dev          # run the app with hot reload
pnpm check        # lint, format check, type-check, and Vitest tests
pnpm typecheck    # type-check main, preload, Core Engine and renderer
pnpm test         # Core Engine and renderer tests (Vitest)
pnpm test:e2e     # build the app and run the Electron smoke tests (Playwright)
```

On Linux distributions that restrict unprivileged user namespaces (such as Ubuntu 24.04 and later), the unpackaged Electron binary in `node_modules` can fail to start its sandbox. CI works around this with `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, and the same setting works for local development.

## Layout

| Path            | What lives there                                                                        |
| --------------- | --------------------------------------------------------------------------------------- |
| `src/core/`     | The **Core Engine**: framework-agnostic TypeScript with no Electron or Vue imports.     |
| `src/shared/`   | The typed IPC bridge contract shared by the main, preload and renderer processes.       |
| `src/main/`     | Electron main process: window lifecycle and IPC handlers that call the Core Engine.     |
| `src/preload/`  | Exposes the typed bridge to the renderer as `window.loadout`.                           |
| `src/renderer/` | Vue 3 UI. Talks to the Core Engine only through the bridge.                             |
| `e2e/`          | Playwright smoke tests that boot the built app against a temporary user data directory. |

## Testing seams

1. **Core Engine** (`src/core/**/*.test.ts`): drives the public `createCoreEngine` API against real temporary directories.
2. **Renderer** (`src/renderer/**/*.test.ts`): renders the Vue app with the real Core Engine supplied as the bridge.
3. **Electron smoke** (`e2e/`): boots the built app and checks the window renders and talks to the Core Engine over IPC.
