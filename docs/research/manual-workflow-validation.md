# First manual packaging run

> **Research date:** 2026-12-18
>
> **Scope:** Validate [#74](https://github.com/c-eg/loadout/issues/74) without a temporary public branch. This is a proposed procedure. No run was performed.

---

## Recommendation

**Review locally, merge the manual workflow, then run Windows on `main` before closing #74.** Keep the issue open through verification. A Windows-only pass satisfies the run requirement. Linux needs equivalent evidence before shipping it.

[Loadout](https://github.com/c-eg/loadout) is public. Its [default branch contained only CI](https://github.com/c-eg/loadout/tree/5f14eda0398fd1c49f22668c011d8e52795f14ae/.github/workflows) at review time. GitHub requires [write access and a dispatchable workflow on the default branch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). The [event reference](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch) describes CLI/API branch selection after a first run. Neither [`gh workflow run --ref`](https://cli.github.com/manual/gh_workflow_run) nor the [REST `ref`](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) bootstraps a new manual-only workflow. Both select a branch or tag containing the workflow. Check the resulting SHA because a branch can move.

## Before merge

- Run [actionlint](https://github.com/rhysd/actionlint) locally and [`pnpm.cmd test:win` on a disposable Windows desktop](../agents/build-and-ci.md#windows-x64-installer). These check workflow syntax and installer behavior. Hosted runner setup, dispatch and downloads still need a real run.
- If hosted evidence is essential earlier, use an authorized standalone private repository with the reviewed candidate on its default branch. Check [Actions costs for private repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions) first. Record it as a rehearsal since repository settings can differ.
- Avoid a temporary [branch-filtered push](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push). It can exercise jobs before merge but changes the trigger and [exposes the branch publicly](https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories). [Public forks are also public](https://docs.github.com/en/pull-requests/reference/forks), and commits can remain accessible after fork deletion.

## After merge

1. In Actions, select **Verify downloads → Run workflow** on the reviewed `main` revision with Linux off. Keep [`contents: read` and no live credentials](https://docs.github.com/en/actions/reference/security/secure-use). Confirm Windows checks passed, no Linux job ran and no tag or release was created.
2. Download `Loadout-Windows-x64`. [Any signed-in reader can download artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts), so include only the installer and checksum. Compare [`Get-FileHash -Algorithm SHA256`](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/get-filehash) on the extracted installer with its `.sha256` file. An [artifact digest](https://github.com/actions/upload-artifact#outputs) for a ZIP covers the archive.
3. Record the [run URL, attempt, head SHA and job results](https://cli.github.com/manual/gh_run_view) in #74 with the installer filename, verified hash and manual checks performed or pending, including [sign-in and sign-out](../agents/build-and-ci.md#manual-github-check). Logs and artifacts default to [90 days](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts). [Retention can be shorter and deleting a run removes its artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/remove-workflow-artifacts).
