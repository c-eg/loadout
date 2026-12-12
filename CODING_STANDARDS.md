# Coding Standards

Design judgement calls for this repo (linting and formatting are enforced by tooling).

- **State modeling**: Model async and UI states as discriminated unions so invalid flag combinations are unrepresentable.
- **Persistence boundaries**: Keep JSON file schemas private inside their storage/file module and expose domain-level read/write helpers to `CoreEngine`.
- **Domain identifiers**: Use narrow string unions for closed domain identifier sets (such as built-in Target IDs) in place of raw `string`.
- **Test setup**: Extract a shared sandbox helper as soon as a filesystem or environment fixture repeats across test suites.
