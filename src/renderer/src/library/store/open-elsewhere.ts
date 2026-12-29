import { messageOf } from "../../../../shared/error-message";
import type {
  LibrarySkill,
  Target,
  UnmanagedSkill,
} from "../../../../shared/loadout-bridge";
import { useLoadoutBridge } from "../../loadout-bridge";
import { useToasts } from "../../toasts";
import { hasAvailableUpdate } from "../skill-status";

/** Opens folders and links without interrupting a pending change or question. */
export function useOpenElsewhere() {
  const bridge = useLoadoutBridge();
  const { notify, dismiss } = useToasts();

  async function open(id: string, what: string, launch: () => Promise<void>) {
    try {
      await launch();
      dismiss(id);
    } catch (error) {
      notify({
        id,
        kind: "error",
        message: `Loadout couldn't open ${what}: ${messageOf(error)}`,
      });
    }
  }

  return {
    openDataFolder() {
      void open("open-data-folder", "your Library's folder", () =>
        bridge.openDataFolder()
      );
    },
    openTargetFolder({ id, name }: Target) {
      void open(`open-folder:${id}`, `the ${name} Skills Folder`, () =>
        bridge.openTargetSkillsFolder(id)
      );
    },
    openUnmanagedSkill({ name, target }: UnmanagedSkill) {
      void open(
        `open-unmanaged:${target.id}/${name}`,
        `the ${name} folder`,
        () => bridge.openUnmanagedSkillFolder({ targetId: target.id, name })
      );
    },
    openGitHubPage(url: string) {
      void open("open-github-page", "that page", () =>
        bridge.openGitHubPage(url)
      );
    },
    openSource({ name }: LibrarySkill) {
      void open(`open-source:${name}`, `${name} on GitHub`, () =>
        bridge.openSkillSource(name)
      );
    },
    openChanges(skill: LibrarySkill) {
      if (!hasAvailableUpdate(skill)) {
        return;
      }

      const { name, update } = skill;
      const { commitSha } = update;
      void open(`open-changes:${name}`, `the changes to ${name}`, () =>
        bridge.openSkillChanges(name, commitSha)
      );
    },
  };
}
