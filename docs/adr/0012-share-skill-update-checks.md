# Share Skill Update Checks and leave manual retries to the user

A scheduled **Skill Update Check** can start when Loadout opens or regains focus, just as someone clicks **Check for Updates**. Running those checks one after the other still spends GitHub requests twice, so both requests share one check and its result. The same cooldown applies to both and survives a restart.

An interrupted manual check may have started hours before GitHub allows another request. Retrying can also apply updates when automatic updates are enabled. Loadout saves progress, reports the failure and lets the user decide when to retry. A timer expiring, restarting Loadout or signing in can make **Retry** available. None of these events resumes a failed manual check.

## Consequences

- Manual and scheduled checks share a 60-second cooldown from successful completion. After a network failure, users can retry after 10 seconds. The existing 15-minute retry interval applies to failed scheduled checks only. A manual failure never schedules a retry. A successful manual check counts towards the user's chosen schedule.
- A check can span several GitHub rate limit windows. With five requests reserved, even a fresh anonymous allowance cannot cover [56 distinct repository branches](../research/skill-update-check-cooldown.md#what-a-check-costs). To keep sign-in optional, Loadout checks large **Libraries** in batches. A user who retries continues with the remaining **Managed Skills**.
- Loadout estimates the cost before starting, monitors the remaining allowance during a check and honours GitHub's retry times. The longest applicable wait wins. Deadlines survive restarts. Anonymous and signed-in allowances are separate so signing in can clear an anonymous restriction (see [ADR-0002](0002-github-https-fetching-without-git.md)).
- The cooldown applies only to **Skill Update Checks**. Users can still add **Skills** and apply known updates, subject to GitHub's limits.

## Feedback in the Library

Keep the list in place and usable throughout a check. Disable **Check for Updates** immediately, keep its width fixed and show the spinning refresh icon and **Checking…** only if the check takes longer than 200 ms. Respect reduced motion. During a wait, show a clock and **Check again in 0:59**. Explain longer GitHub waits on hover and keyboard focus. An empty **Library** has nothing to check, so the button stays disabled.

Show one result for a manual check. Report updates applied automatically as well as those still available. Only report that all **Skills** are up to date after checking every **Managed Skill**. Scheduled successes stay silent unless the user joined the check.

- If GitHub interrupts a check, show progress and the earliest retry time. For example, “Couldn't finish checking for updates. Checked 42 of 68 Skills. You can retry at 14:32.” Offer **Sign in with GitHub** to anonymous users.
- If some **Sources** were unavailable, include their count in the result. **View affected Skills** temporarily shows those **Skills** and the reasons. **Show all Skills** restores the previous search, filters, expanded rows and scroll position.

Use reusable bottom-right notifications so feedback never moves the list. Show up to three at once, queue the rest and replace duplicates. Success and information messages last four seconds, paused on hover or keyboard focus. Warnings and errors stay until dismissed or resolved. Support dismissal, optional actions, screen reader announcements and reduced motion. Initially only **Skill Update Checks** use these notifications.
