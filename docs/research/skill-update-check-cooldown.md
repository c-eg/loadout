# Skill Update Check cooldown

> **Research date:** 2026-12-18
>
> **Scope:** Manual and scheduled Library checks against GitHub, following [ADR-0002](../adr/0002-github-https-fetching-without-git.md) and [ADR-0021](../adr/0021-github-cli-for-authenticated-access.md) (formerly ADR-0008).

---

## Recommendation

**Use 60 seconds from successful completion for both access modes.** This gives repeated clicks a predictable limit while allowing a recheck soon after a push. GitHub [recommends efficient polling](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#avoid-polling) and honoring `X-Poll-Interval` when present. The minute after success is a Loadout choice. Even one anonymous request per minute could spend the entire hourly allowance.

## What a check costs

GitHub's [primary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-primary-rate-limits) are **60/hour per IP** anonymously and typically **5,000/hour per user** signed in, shared with other clients. GitHub exempts [conditional GETs returning 304](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests) from primary usage only when properly authorized. Budget for anonymous 304s and all 200s. [Secondary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits) still apply.

- [Loadout requests each distinct repository and branch once](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/sources/github-source-adapter.ts#L603-L633), even for multiple Managed Skills. A matching installed commit ends the lookup. [Branch ETags and tree listings](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/sources/github-source-adapter.ts#L344-L381) live in memory per credential or anonymous session. After restart, assume a cold cache.
- A different commit costs [one GET per uncached parent tree](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/sources/github-source-adapter.ts#L409-L439), plus the Skill tree if changed and uncached. A changed `skills/foo` can therefore take four GETs including the branch.
- Applying updates automatically [rechecks Sources](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/library/skill-updates.ts#L128-L152) and adds [one recursive tree GET per Skill and one download per file](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/sources/github-source-adapter.ts#L441-L469). Files use [REST blobs when signed in and raw URLs otherwise](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/sources/github-source-adapter.ts#L291-L306).

Assume one branch per repository, a full anonymous window, no other traffic and no extra lookups. Reserving five requests leaves `floor(55 / repositories)` complete checks.

| Repositories | Requests for a full check plus reserve | Full checks per window |
| -----------: | -------------------------------------: | ---------------------: |
|            1 |                                      6 |                     55 |
|            5 |                                     10 |                     11 |
|           10 |                                     15 |                      5 |
|           20 |                                     25 |                      2 |
|           56 |                                     61 |                      0 |

At ten repositories, 60 checks send 600 branch GETs. Signed in, even 600 responses with status 200 fit within the usual 4,995 requests after the reserve. Authorized 304s reduce the charge.

## Loadout policy

1. **Share one running check and persist deadlines across restarts.** Keep the [existing six-hour or daily schedule and 15-minute scheduled retry](https://github.com/c-eg/loadout/blob/e007277f6b88e879e5002ced56986d4b4b74d416/src/core/library/skill-updates.ts#L15-L27) for scheduled checks. After a failed manual check, [notify the user and wait for them to retry](../adr/0012-share-skill-update-checks.md). Allow manual retry after 10 seconds on network failure. Apply the latest applicable deadline.
2. **Protect the reserve.** Track [remaining requests and reset time](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#checking-the-status-of-your-rate-limit) separately for anonymous access and each account. If unknown, learn from the first response. Reassess before extra lookups and stop at five. Shared usage makes the reserve best effort. If a full window cannot cover a check, [split it across windows](../adr/0012-share-skill-update-checks.md#consequences) and offer sign-in to speed it up.
3. **Respect [GitHub's retry rules](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#exceeding-the-rate-limit).** On a rate-limit 403 or 429, stop. Honor `Retry-After` in seconds and, at zero remaining, `X-RateLimit-Reset` in UTC epoch seconds. Without usable timing, wait at least a minute. Use bounded exponential backoff for repeated secondary limits.
