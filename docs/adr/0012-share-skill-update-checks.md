# Share Skill Update Checks and leave manual retries to the user

A scheduled **Skill Update Check** can start when Loadout opens or regains focus, just as someone clicks **Check now**. Running those checks one after the other still spends GitHub requests twice, so both requests share one check and its result. The same cooldown applies to both and survives a restart.

An interrupted manual check may have started hours before GitHub allows another request. Retrying can also apply updates when automatic updates are enabled. Loadout saves progress, reports the failure and lets the user decide when to retry. A timer expiring, restarting Loadout or connecting GitHub CLI can make **Try again** available. None of these events resumes a failed manual check.

## Consequences

- Manual and scheduled checks share a 60-second cooldown from successful completion. After a network failure, users can retry after 10 seconds. The existing 15-minute retry interval applies to failed scheduled checks only. A manual failure never schedules a retry. A successful manual check counts towards the user's chosen schedule.
- A check can span several GitHub rate limit windows. With five requests reserved, even a fresh anonymous allowance cannot cover [56 distinct repository branches](../research/skill-update-check-cooldown.md#what-a-check-costs). To keep connecting GitHub CLI optional, Loadout checks large **Libraries** in batches. A user who retries continues with the remaining **Managed Skills**.
- Loadout estimates the cost before starting, monitors the remaining allowance during a check and honours GitHub's retry times. The longest applicable wait wins. Deadlines survive restarts. Anonymous and connected allowances are separate so connecting GitHub CLI can clear an anonymous restriction (see [ADR-0002](0002-github-https-fetching-without-git.md) and [ADR-0021](0021-github-cli-for-authenticated-access.md)).
- The cooldown applies only to **Skill Update Checks**. Users can still add **Skills** and apply known updates, subject to GitHub's limits.

## Feedback on Updates

**Updates** is the one place that lists what a check found: new versions, and the reasons some **Sources** were unavailable. It stays in place and usable throughout a check. Make **Check now** unavailable immediately and show the spinning icon and **Checking…** only if the check takes longer than 200 ms. Respect reduced motion. During a wait, say **Check again at 14:32** beside the button, without counting down, and say on the page when GitHub's limits are why. Round times up to the minute. An empty **Library** has nothing to check, so the button stays disabled.

Show one result for a manual check, wherever the user is by then. Report updates applied automatically as well as those still available. Only report that all **Skills** are up to date after checking every **Managed Skill**, and stop once a **Skill** is added or a later check fails. A **Skill** that is removed and added again counts as a new one, even at the same revision. Scheduled successes stay silent unless the user joined the check. Failed scheduled checks explain themselves on **Updates**.

- If GitHub interrupts a check, show progress and the earliest retry time. For example, “GitHub limits how often Loadout can check. Checked 42 of 68 Skills. Try again at 14:32.” Offer **Set up in Settings** to anonymous users.
- If some **Sources** were unavailable, say how many **Skills** Loadout couldn't check. **Open Updates** shows which.

Use reusable bottom-right notifications so feedback never moves the list. Show up to three at once, queue the rest and replace duplicates. Success and information messages last four seconds, or ten with an action such as **Undo**, paused on hover or keyboard focus. Warnings and errors stay until dismissed or resolved. Support dismissal, optional actions, screen reader announcements and reduced motion.
