# loadout

A desktop app (Windows, macOS, Linux) for installing and managing AI **Skills** across the AI tools on your computer. See [`GLOSSARY.md`](GLOSSARY.md) for the domain language and [`docs/adr/`](docs/adr/) for architecture decisions.

## GitHub access

Public repositories work without an account. For private repositories and a higher [GitHub API rate limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), choose **Settings → Sign in with GitHub**. Copy the code, open [GitHub's device page](https://github.com/login/device) and confirm the app name and permissions. Keep Settings open until you see your username.

The [GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) must be installed on the account or organization that owns each private repository. Grant access only to the repositories you need. You must also have read access yourself. Maintainers should enable Device Flow, keep **Contents** read-only and leave other optional permissions disabled. The desktop client uses the public client ID in [the main process](src/main/index.ts). It needs no client secret or private key.

Loadout stores the account name, token and expiry in `github.enc` under Electron's user data folder, encrypted with [`safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage). Sign-in requires an available system keychain. Linux requires a supported keyring such as Secret Service or KWallet. OS encryption has platform-specific limits, particularly for other programs running as the same Windows user.

**Sign out** removes the saved account from this computer. Installed Skills and their Source metadata stay on disk. To revoke the app's authorization on GitHub, use [Authorized GitHub Apps](https://github.com/settings/apps/authorizations). Loadout discards refresh tokens and prompts you to sign in again when access expires or is revoked.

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

Development builds using `LOADOUT_GITHUB_API_URL` or `LOADOUT_GITHUB_RAW_URL` for fixtures run anonymously and ignore saved accounts. Packaged builds ignore these overrides.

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
