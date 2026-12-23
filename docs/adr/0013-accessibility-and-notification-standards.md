# Meet WCAG 2.2 AA and High Contrast Mode with native dialogs, unified toasts, and preserved focus

Loadout's renderer targets WCAG 2.2 Level AA across Light and Dark themes along with Windows High Contrast Mode (`forced-colors: active`). Every screen and upcoming feature follows four structural rules:

- Bottom-right toasts carry all visible completion notifications without printing inline completion status lines.
- One persistent visually-hidden polite live region announces status, progress, and quiet direct manipulations to screen readers.
- Every modal dialog uses the standard HTML `<dialog>` element opened with `showModal()`.
- Interactive controls that stay mounted remain focusable via `aria-disabled` with handler guards while async work is in flight.

## Considered Options

- **Keep inline printed completion lines alongside toasts**: Rejected because status paragraphs on a screen shift layout, linger inconsistently across views, and duplicate the reusable bottom-right notification system introduced in [ADR-0012](0012-share-skill-update-checks.md).
- **Keep custom `<div>` modal overlays and manually toggle `inert` across shell landmarks**: Rejected because hand-wiring background isolation across the top bar, kept-mounted screens, and toast stack is brittle; native `<dialog>.showModal()` places modals in the browser top layer and makes background content inert automatically.
- **Disable controls natively (`disabled`) during async IPC and rely on post-action focus restoration**: Rejected because Chromium immediately drops keyboard focus to `document.body` whenever a focused control becomes natively disabled, breaking keyboard flow across **Target** switches, per-Target **Managed Skill** switches, **Settings** update controls, and row actions.
- **Convert top-bar screen navigation into ARIA tabs (`role="tablist"`)**: Rejected because **Library**, **Updates**, and **Settings** behave as top-level application screens rather than inline tab panels; keeping `<nav>` with `aria-current="page"`, per-screen document titles, and a skip link matches desktop navigation expectations cleanly.

## Consequences

- **Notifications extend [ADR-0012](0012-share-skill-update-checks.md)**: Completed user-facing notifications—including installing **Skills**, applying **Skill** updates, resolving **Drift**, removing **Managed Skills** or **Unmanaged Skills**, and cleaning up a **Target**—use the bottom-right toast stack with non-color-only severity icons and contextual dismiss labels. **Skill Update Checks** keep [ADR-0012](0012-share-skill-update-checks.md)'s rules for which results notify and when retries are offered; silent scheduled successes stay silent in both toasts and the screen-reader announcer.
- **Persistent status announcer**: No `role="status"` or polite live region mounts with its message already present (including loading skeletons and transient in-progress states). Transient in-progress states may remain visually inline or as skeletons while speaking through one persistent visually-hidden `aria-live="polite"` region, alongside quiet visual changes (switch saves, **Library** search counts, **Add Skills** selections, and **Settings** preference saves). Mounted page-level `role="alert"` error banners remain for errors without duplicating announcements.
- **Modal dialogs and deferred feedback**: Every modal dialog uses `<dialog>` opened with `showModal()` only after its host screen is visibly revealed in the DOM (preserving the existing visibility guard on kept-mounted screens), focuses a safe default choice on open, and restores focus to its trigger (or the screen heading if the trigger unmounted) on close. Because `showModal()` makes the surrounding shell—including the toast stack and persistent announcer—inert, auto-dismiss timers on open toasts pause while a modal is open, new non-modal toasts and announcements wait until dismissal, and feedback that still applies is shown and announced once on close.
- **Focus preservation**: In-flight controls that remain mounted use `aria-disabled="true"` with handler guards instead of native `disabled`. Any flow that unmounts the active control or view (such as leaving **Add Skills**, completing an update or **Drift** fix, removing a **Skill**, or moving between GitHub sign-in steps) explicitly hands focus to a sensible surviving control or heading.
- **Visual and interaction standards**:
  - Keep decorative card and row dividers subtle, while interactive control borders and unchecked switches meet WCAG 2.2's 3:1 non-text contrast requirement.
  - Ensure text, active tinted badges and pills, and countdown labels meet 4.5:1 contrast across Light and Dark themes, and preserve switch, selection, badge, and navigation states under `forced-colors: active`.
  - Dismiss hover/focus tooltips with `Escape`, gate transitions behind `prefers-reduced-motion`, meet 24×24px minimum target sizes, and give repeated row and toast actions contextual `aria-label`s that include the visible label (WCAG 2.5.3) and place it first (WCAG best practice).
- **Automated enforcement**: Electron Playwright tests must run `@axe-core/playwright` against the real Chromium renderer in Light and Dark themes (including open dialogs and menus), complemented by Vitest focus and announcement checks and manual screen-reader verification.
