# Give each question its own page and share one Library between them

The **Library** used to answer everything on one screen, with filters for updates, **Drift** and **AI Tools**, a grid of switches per **Skill** and a separate **AI Tools** screen. People setting up a second **AI Tool** had to work out which filter, menu and button to combine. Loadout now gives each question a page of its own:

- **Library** — which **Skills** do I have, and which are on in this **AI Tool**? **Updates** and the **AI Tools** are listed beside the **Skills**. Each has a page with one switch per **Skill**. Each **Skill** has a page with one switch per **AI Tool**.
- **Updates**, a page of the **Library** — what's new? New versions, and **Sources** Loadout couldn't check.
- **Settings** — how should Loadout behave? This includes which **AI Tools** it manages.

Pages use the words people would use themselves, such as **Edited outside Loadout** for a **Modified** copy. The [glossary](../../GLOSSARY.md) records both. Loadout never picks an answer for the user.

## Considered Options

- **Add the missing steps to the existing screen**: Rejected because each addition made the filters, badges and menus around it harder to read.
- **A grid of Skills against AI Tools**: Rejected because it needs a legend for its states, scrolls in both directions and leaves little room for names at high zoom.
- **A tab for Updates**: Built first, then moved. It is about the same **Skills** as the **Library**, and is often empty.
- **Ask what to do about each Modified or Missing copy in Updates**: Built, then removed. Nine such copies made a wall of buttons, for questions nobody has to answer. Leaving a copy as the user left it is always safe.
- **Turn a Skill off once its copy is Modified**: Rejected because the **AI Tool** still uses that copy, so off would be untrue. Undoing the edits would also leave it off.
- **Keep a copy of the Library in each screen**: Rejected because the screens now show the same **Skills** and **AI Tools**, so a change on one had to be passed to the others and could briefly disagree.

## Consequences

- One store reads the **Library** and makes one change at a time for every screen (`src/renderer/src/library/library-store.ts`). A question stays on the screen where the change began, and **Updates** counts as one. A problem does too. A question waiting on another screen never holds up the one the user is on. It stays there until they answer it, or until a change elsewhere settles it.
- An answer counts only for what the user was looking at. Leaving out a **Skill** or **AI Tool**, choosing another folder to add, a newer version arriving or the files changing asks again (see [ADR-0006](0006-pause-and-ask-on-outside-changes.md)). A question that waits shows how things are now, but its answer still covers only the edits the user was asked about. Keeping edits is the exception. It deletes nothing, so it covers edits made since too.
- A **Missing** copy counts as off everywhere, because the **AI Tool** can't use it. Turning the **Skill** on there copies it again, alone or with others.
- Updating asks first if any copy is **Modified**. For one **Skill**, it asks whether to keep the edits. For all of them, it offers to leave out the **Skills** with edits, which then stay in the list. Leaving edits alone without asking looked just like overwriting them. The update and the answer go through together or not at all. If the user made edits since the page was read, nothing is updated until they answer. Automatic updates have nobody to ask, so they leave edited copies alone and update the rest. A copy whose edits are undone catches up by itself.
- On the page of a **Skill** or an **AI Tool**, **Resolve…** is beside each **Modified** copy and asks the same question. Keeping the edits makes the copy an **Unmanaged Skill**. Only an answer that says so deletes edits: using the **Library** or new version, or turning the **Skill** off there.
- An empty profile opens a setup page. It ends when the user finishes or skips it, not when their first choice makes it look finished.
- A list has one filter: what's on or off in an **AI Tool**, or what's in use or not in the whole **Library**. It says how many there are of each. A search looks in every repository and narrows those numbers too, so a match the filter hides still shows. A button for many **Skills** changes only those in the list and says how many.
- An **AI Tool**'s page is only about its **Skills**. Its folder and whether Loadout manages it are in Settings, which says nothing about its **Skills**.
- Pages don't explain themselves. Text about what a page or button does means the design needs work.
- Anything that acts looks like a button, and the page's main action is the filled one. Underlined text is always a link that opens the browser. Tabs, the list of **AI Tools**, **Skill** rows and repository headings are ways around the app, so they keep their own look.
