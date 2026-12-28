# Give each question its own page and share one Library between them

The **Library** used to answer everything on one screen, with filters, badges and a grid of switches per **Skill**, beside a separate **AI Tools** screen. People setting up a second **AI Tool** had to work out which of them to combine. Now each question has a page:

- **Library** — which **Skills** do I have, and where are they on? An **AI Tool**'s page has one switch per **Skill**. A **Skill**'s page has one switch per **AI Tool**.
- **Updates**, in the **Library** — what's new, and which **Sources** couldn't Loadout check?
- **Settings** — how should Loadout behave, and for which **AI Tools**?

Loadout never picks an answer for the user. Pages use the words people would use themselves, which the [glossary](../../GLOSSARY.md) records.

## Considered Options

- **Add the missing steps to the existing screen**: Rejected because each one made the filters, badges and menus around it harder to read.
- **A grid of Skills against AI Tools**: Rejected because it needs a legend, scrolls both ways and leaves little room for names at high zoom.
- **A tab for Updates**: Built, then moved. It is about the same **Skills** as the **Library**, and is often empty.
- **Ask about every Modified or Missing copy in Updates**: Built, then removed. Nine of them made a wall of buttons, for questions nobody has to answer.
- **Update everything else and leave edits alone without asking**: Built, then changed. It looked just like overwriting them.
- **Turn a Skill off once its copy is Modified**: Rejected because the **AI Tool** still uses that copy. Undoing the edits would also leave it off.
- **Keep a copy of the Library in each screen**: Rejected because every change had to be passed on, and screens could briefly disagree.

## Consequences

- One store reads the **Library** and makes one change at a time for every screen (`src/renderer/src/library/library-store.ts`). A question or problem stays on the screen where it began, so it never holds up the others. A change elsewhere can settle it.
- An answer covers only what the user was asked about. If the **Skills**, **AI Tools**, version or files change, Loadout asks again (see [ADR-0020](0020-save-the-library-before-deleting-old-files.md)). Keeping edits deletes nothing, so it covers later edits too.
- An update and the answer about its **Modified** copies go through together or not at all. Automatic updates have nobody to ask, so they leave those copies alone. Once the edits are undone, a copy catches up by itself.
- **Resolve…** is beside a **Modified** copy wherever it can be turned off, and answers for that **AI Tool**. When every **Skill** is filtered to the modified ones, it has an answer for each **AI Tool** at once, and any can wait. Keeping the modified copy makes it an **Unmanaged Skill**. Only an answer that says so deletes it.
- A list has one filter, with a count for each choice. It is a menu, so another choice takes no more room. New versions aren't one, because **Updates** lists them. A search changes those counts, so a match the filter hides still shows. A button for many **Skills** changes only those in the list. It says **Turn on all**, because the filter and the count on each repository already say how many are on.
- An **AI Tool**'s page is only about its **Skills**, and Settings says nothing about them.
- Pages don't explain themselves. Text about what a page or button does means the design needs work.
- Anything that acts looks like a button, and the page's main action is the filled one. Underlined text always opens the browser. Ways around the app, such as tabs and **Skill** rows, keep their own look.
