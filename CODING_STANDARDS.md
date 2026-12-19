# Coding Standards

Design judgement calls for this repo (linting and formatting are enforced by tooling).

- **State modeling**: Model async and UI states as discriminated unions so invalid flag combinations are unrepresentable.
- **Kept-mounted views** — Review how data stays current across focus changes, changes on other screens and failed loads. Check what happens when a refresh overlaps another read or a user action. Late results must preserve newer data and the user's current choices, and failed loads need a working retry path.
- **Dialog dismissal** — Trace Escape, Cancel and close through each caller of a shared dialog. Check that cancelling the flow discards queued destructive choices and returns focus to a meaningful control that still exists.
- **Persistence boundaries**: Keep JSON file schemas private inside their storage/file module and expose domain-level read/write helpers to `CoreEngine`.
- **Best-effort state** — Check that a failed cache write leaves the underlying operation usable. Before reusing partial results, consider what elapsed time, a different GitHub account or changes to the Library and Targets invalidate. Check that the result describes what was actually verified.
- For **persisted preferences**, check how the app recovers from missing files, malformed JSON and invalid values. If a destructive or automatic action requires consent, keep it disabled unless the app can verify the user's opt-in.
- For **scheduled work**, review failure recovery separately from successful runs. Check when retries become due, what happens when triggers overlap, and which results and timing decisions survive a restart.
- **Domain identifiers**: Use narrow string unions for closed domain identifier sets (such as built-in Target IDs) in place of raw `string`.
- **Filesystem mutation ordering**: Keep the Library manifest and Library copy consistent across partial failures: on placement, stage/write copies before updating the manifest and roll back on failure; on removal, remove Target copies and the manifest entry before deleting the Library folder.
- **Test setup**: Extract a shared sandbox helper as soon as a filesystem or environment fixture repeats across test suites.
- **Links in Skills Folders**: Code that reads, compares, replaces, or deletes inside a Skills Folder decides explicitly how symbolic links and junctions are treated (follow, reject, or count as changed), and covers that decision with a `linkFolder` test (`src/core/testing/folder-files.ts`).
- **Protected folders**: When a change must keep an operation out of a folder (a real Skills Folder, a profile, the development Library or sandbox), enumerate every folder the operation can write to, including indirect writes through shared storage such as the Library. Check overlap in both directions: each folder inside the other through a parent folder or a link that points back across the boundary. Cover each overlap with a test that compares the protected folder's `filesIn` before and after.
- **Recovery after skipped work**: When a change skips a Target because it is paused, undetected or disabled, verify how that Target catches up once it is available again, through explicit re-enable, a resolved clash, re-detection and a restart, without writing to it while it is unavailable.
- **GitHub token handling**: Changes to GitHub sign-in, token storage, or GitHub requests keep the boundaries recorded in ADR-0008 (`docs/adr/0008-github-auth-and-electron-security-boundaries.md`).
