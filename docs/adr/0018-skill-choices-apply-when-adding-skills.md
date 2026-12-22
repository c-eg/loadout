# Apply Skill Choices when adding Skills, not in the background

A **Target** can have a **Skill Choice**: every **Skill**, everything from chosen repositories, or only the **Skills** the user picks. Saving one turns on the matching **Managed Skills** once. After that it only decides whether **Add Skill** starts with the **Target** selected. **Skills** join the **Library** only through **Add Skill**, so that covers every new one while the user can still see it and deselect it.

A **Skill Choice** never turns a **Skill** off, and Loadout never enforces it later. A **Target** set to every **Skill** can still have some turned off by hand or left out of an installation. The count in **AI Tools** shows when a **Target** is behind on what its choice covers, and the Library's **Not active** filter lists everything that's off there. Both let the user catch it up.

## Considered Options

- **Keep each Target in sync with its choice**: Rejected because Loadout would have to remember every exception, such as a **Skill** turned off by hand, or undo what the user did. It would also write into a **Skills Folder** without anyone asking at that moment (see [ADR-0006](0006-pause-and-ask-on-outside-changes.md)).
- **Copy the Skills active in another Target**: Rejected because it needs a **Target** to compare with, skips **Managed Skills** kept only in the **Library**, and has to be repeated after each installation.

## Consequences

- A **Target** without a **Skill Choice** starts selected in **Add Skill**, as it did before choices existed.
- Turning on many **Skills** leaves any **Unmanaged Skill** with the same name alone, then asks whether to replace it. The rest are already on by then.
- The choice survives turning off the **Target**, but applies only while Loadout manages it.
