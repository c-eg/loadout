# Apply Skill Choices when adding Skills, not in the background

A **Target** can have a **Skill Choice**: every **Skill**, everything from chosen repositories, or only the **Skills** the user picks. A new **Target**'s page asks for one, and answering turns on the matching **Managed Skills** once. After that it only decides whether **Add Skills** starts with the **Target** ticked, so it is changed in Settings, as what happens to new **Skills**. Changing it there turns nothing on or off. **Skills** join the **Library** only through **Add Skills**, so that covers every new one while the user can still see it and untick it.

A **Skill Choice** never turns a **Skill** off, and Loadout never enforces it later. A **Target** set to every **Skill** can still have some turned off by hand or left out of an installation. The **Target**'s page counts what's on, lists what's off and turns on the rest of a repository at once, so the user can catch it up.

## Considered Options

- **Keep each Target in sync with its choice**: Rejected because Loadout would have to remember every exception, such as a **Skill** turned off by hand, or undo what the user did. It would also write into a **Skills Folder** without anyone asking at that moment (see [ADR-0006](0006-pause-and-ask-on-outside-changes.md)).
- **Copy the Skills active in another Target**: Rejected because it needs a **Target** to compare with, skips **Managed Skills** kept only in the **Library**, and has to be repeated after each installation.

## Consequences

- A **Target** without a **Skill Choice** starts unticked in **Add Skills**. Only the user's own answer ever ticks one for them, and the page says which answer did.
- Turning on many **Skills** leaves any **Unmanaged Skill** with the same name alone, then asks whether to replace it. The rest are already on by then.
- Turning on many **Skills** can be undone, which also restores the previous choice. It turns off only what that action turned on, and leaves alone any copy edited since and any **Skill** the user has since turned on or off there themselves. Replacing an **Unmanaged Skill** can't be undone, because its files are gone.
- The choice survives turning off the **Target**, but applies only while Loadout manages it.
