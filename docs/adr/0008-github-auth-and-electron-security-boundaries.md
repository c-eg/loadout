# Keep GitHub tokens in the main process and in strong storage

Signing in to GitHub is optional (ADR-0002). Access and refresh tokens live only in the Electron main process and in `github.enc`, encrypted with `safeStorage`. They never cross the IPC bridge to the renderer or enter the **Library** manifest. Loadout sends the refresh token only to GitHub's token endpoint.

Loadout originally discarded refresh tokens. That forced users to sign in again whenever they reopened the app after the eight-hour access token expired, including after an **App Update**. We now accept the risk of keeping a longer-lived credential in the same protected store so that sign-in survives those restarts. [GitHub's device flow supports renewal](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) without embedding a client secret in the desktop app.

## Considered Options

- **Accept any `safeStorage` backend that reports encryption as available**: Rejected because on Linux this includes `basic_text`, which protects the token only with a hard-coded password. Sign-in requires Secret Service (`gnome_libsecret`) or KWallet; Linux users without either keep public **Sources**.
- **Follow redirects on authenticated requests**: Rejected because a redirect could send the token to a URL Loadout didn't choose. Authenticated requests use `redirect: "error"`; anonymous API requests follow at most one `301` within `api.github.com`, for renamed public repositories.

## Consequences

- Anyone who can decrypt the saved refresh token can renew access until the token is used, revoked or expires after six months. Signing out deletes the local credentials. Users can revoke the app's authorization on GitHub.
- Loadout renews on demand. Concurrent requests share a single exchange because GitHub invalidates both old tokens on renewal. Loadout replaces them together before using the new access token. If GitHub accepts the exchange but the replacement is lost, the user needs to sign in again.
- Renewal is coordinated within one process, so only one copy of Loadout may use a profile at a time (see [ADR-0003](0003-canonical-library-and-managed-copies.md)). Two could try the same refresh token and clear the saved sign-in when GitHub rejects the second exchange.
- Profiles from earlier versions keep working until their saved access token expires. Only a new sign-in can supply the missing refresh token.
- A signed-in user who adds a renamed repository must enter its new name.
- Development builds that point `LOADOUT_GITHUB_API_URL` or `LOADOUT_GITHUB_RAW_URL` at fixture servers run anonymously and ignore the saved account, so the token never reaches a non-GitHub host.
