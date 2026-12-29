# Coding Standards

Design judgement calls for this repo (linting and formatting are enforced by tooling).

- **Comments**: Write a comment only for a reason or fact that the name, the types and nearby comments leave out.
- **Documentation comments**: Describe an exported type, function, field or method with `/** ... */`, so editors show it on hover. Say what it does, then why. Leave out what the name, types or another comment already say, and write no comment if they say it all. Name the subject instead of opening with "It" or "Those". Comments inside function bodies and about a whole file stay as `//`. Convert older `//` descriptions when you change the code they describe.
- **Parameters**: Prefer one object over several parameters, so each value is named where the function is called. Lint only catches more than four.
- **Vue files**: Keep the template and its wiring in the `.vue` file. Put logic in small named modules beside it, and wording in plain functions.
- **Splitting files and functions**: Split by what each part is for. A length warning is a prompt to look for a part with a purpose of its own.
- **Buttons**: Draw every action as a button. The page's main action is `primary-button`, the rest are `secondary-button` or `icon-button`. Underlined text is for links that open the browser.
- **Self-explanatory screens**: When a control seems to need a sentence explaining it, change the control or its label. Status labels, one-off results and what each answer in a question does are still worth saying.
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
- **GitHub token handling**: Changes to the **GitHub CLI connection** or GitHub requests keep the boundaries recorded in ADR-0021 (`docs/adr/0021-github-cli-for-authenticated-access.md`).
