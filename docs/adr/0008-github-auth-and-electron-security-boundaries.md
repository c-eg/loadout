# Keep the GitHub Token in the Main Process, in Strong Storage, and Short-Lived

Signing in to GitHub is optional (ADR-0002), so whenever convenience and the safety of the user's token pull apart, loadout chooses safety and falls back to anonymous access to public **Sources**. The token lives only in the Electron main process and in `github.enc`, encrypted with `safeStorage`. It never crosses the IPC bridge to the renderer, never enters the **Library** manifest, and is only sent to the exact GitHub URL loadout built.

## Considered Options

- **Accept any `safeStorage` backend that reports encryption as available**: Rejected because on Linux this includes `basic_text`, which protects the token only with a hard-coded password. Sign-in requires Secret Service (`gnome_libsecret`) or KWallet; Linux users without either keep public **Sources**.
- **Keep GitHub's refresh token to renew access silently**: Rejected because it leaves a six-month credential on disk to save an occasional sign-in. loadout stores only the access token, the account name and the expiry, and asks the user to sign in again when access expires or is revoked.
- **Follow redirects on authenticated requests**: Rejected because a redirect could send the token to a URL loadout didn't choose. Authenticated requests use `redirect: "error"`; anonymous API requests follow at most one `301` within `api.github.com`, for renamed public repositories.

## Consequences

- A signed-in user who adds a renamed repository must enter its new name.
- Development builds that point `LOADOUT_GITHUB_API_URL` or `LOADOUT_GITHUB_RAW_URL` at fixture servers run anonymously and ignore the saved account, so the token never reaches a non-GitHub host.
