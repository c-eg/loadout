# Fetch Skills from GitHub Over HTTPS Without Requiring Git

In v1, **Loadout** only supports GitHub **Sources** and fetches repository metadata and skill archives directly over HTTPS (GitHub REST API and archive downloads) rather than shelling out to a local `git` binary. This lets non-technical users install and update skills out of the box on Windows, macOS, and Linux without installing Git or configuring SSH keys.

## Considered Options

- **Shell out to local `git` CLI**: Rejected for v1 because non-technical users often do not have Git installed, and debugging PATH/SSH/credential-helper failures across OSes undermines the GUI experience.
- **Bundle a `git` binary or use `isomorphic-git`**: Rejected for v1 because bundling adds large platform-specific binaries and `isomorphic-git` brings extra edge cases for auth and partial fetches compared to GitHub's HTTP API and archive endpoints.

## Consequences

- Other Git hosts (GitLab, Bitbucket, self-hosted Git) are deferred to post-v1; the fetching layer should still sit behind a clean Source adapter interface so additional hosts can be added later without changing the core model.
- Unauthenticated GitHub API requests are subject to GitHub's per-IP rate limit (60 requests/hour). Update checks should use conditional HTTP requests (`ETag` / `If-None-Match`), and Settings offers an optional **GitHub CLI connection** to unlock 5,000 requests/hour and private repositories while keeping anonymous access as the default. [ADR-0021](0021-github-cli-for-authenticated-access.md) records how those credentials are obtained and protected.
