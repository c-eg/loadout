import { onUnmounted, watch } from "vue";
import { useAnnouncement } from "../../announcements";
import { countLabel } from "../../count-label";
import type { ShelfSkills } from "./shelf-skills";

/**
 * Announces the result count immediately for filters and after typing stops
 * for searches.
 */
export function useResultCount(
  visible: () => boolean,
  { query, filter, listed, incoming, unmanaged }: ShelfSkills
) {
  const announce = useAnnouncement();
  let timer: number | undefined;

  function describeResults() {
    const count =
      listed.value.length + incoming.value.length + unmanaged.value.length;

    if (!count) {
      return "No matching Skills.";
    }

    return `${countLabel(count, "Skill")} shown.`;
  }

  function cancel() {
    window.clearTimeout(timer);
    announce();
  }

  onUnmounted(cancel);
  watch(visible, (shown) => !shown && cancel());
  watch(query, () => {
    if (!visible()) {
      return;
    }

    cancel();
    timer = window.setTimeout(() => announce(describeResults), 300);
  });
  watch(filter, () => visible() && announce(describeResults));
}
