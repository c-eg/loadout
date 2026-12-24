# Choose AI Tools each time Skills are added

**Add Skills** asks which **Targets** get the **Skills** and starts with none ticked. Loadout keeps no rule about what a **Target** should have.

A **Target** with no **Managed Skills** asks which of the ones already in the **Library** it should get: every **Skill**, everything from chosen repositories, or only the ones the user picks. Answering turns those on once. Loadout doesn't save the answer, so it says nothing about **Skills** added later. A **Target** that still has none asks again the next time Loadout opens.

Anything a **Target** missed is easy to find. Its page lists what's off, and one button turns all of it on.

## Considered Options

- **Save the answer and tick that Target in Add Skills**: Built, then rejected. It needed its own setting in Settings for something **Add Skills** already asks, and a tick the user didn't make has to be explained and noticed.
- **Keep each Target in sync with a saved answer**: Rejected because Loadout would have to remember every exception, such as a **Skill** turned off by hand, or undo what the user did. It would also write into a **Skills Folder** without anyone asking at that moment (see [ADR-0006](0006-pause-and-ask-on-outside-changes.md)).
- **Copy the Skills active in another Target**: Rejected because it needs a **Target** to compare with, skips **Managed Skills** kept only in the **Library**, and has to be repeated after each installation.

## Consequences

- Turning on many **Skills** leaves any **Unmanaged Skill** with the same name alone. The button counts only the rest. A **Target**'s first question then asks whether to replace each one. After that, its list says which **Skills** the **Target** has its own version of, and their switches ask.
- Turning on many **Skills** can be undone. It turns off only what that action turned on, and leaves alone any copy edited since and any **Skill** the user has since turned on or off there themselves. Replacing an **Unmanaged Skill** can't be undone, because its files are gone.
