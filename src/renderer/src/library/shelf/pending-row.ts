import { computed, onMounted, onUnmounted, type Ref } from "vue";
import type { PendingSkill } from "../skill-installs";

// Tells the install which of its rows the user can see, so its progress only
// shows elsewhere when they can't.
export function useRowVisibility(
  element: Readonly<Ref<HTMLElement | null>>,
  row: () => PendingSkill
) {
  function setVisible(visible: boolean) {
    const { job, skill } = row();

    if (visible) {
      job.visible.add(skill.name);
    } else {
      job.visible.delete(skill.name);
    }
  }

  let observer: IntersectionObserver | undefined;
  onMounted(() => {
    if (!window.IntersectionObserver) {
      return setVisible(true);
    }

    observer = new IntersectionObserver(
      ([entry]) => setVisible(!!entry && entry.intersectionRatio >= 0.5),
      { threshold: 0.5 }
    );

    if (element.value) {
      observer.observe(element.value);
    }
  });
  onUnmounted(() => {
    observer?.disconnect();
    setVisible(false);
  });
}

// How far along one Skill is. The install only counts files across all of them.
export function useRowProgress(row: () => PendingSkill) {
  const state = computed(() => {
    const { job, index } = row();
    const { stage } = job;

    if (stage.kind !== "downloading") {
      return stage.kind;
    }

    if (index < stage.skillIndex) {
      return "downloaded";
    }

    if (index > stage.skillIndex) {
      return "queued";
    }

    return "downloading";
  });
  const files = computed(() => {
    const { job, skill, offset } = row();

    if (job.stage.kind !== "downloading") {
      return 0;
    }

    const downloaded = job.stage.downloadedFiles - offset;

    return Math.max(0, Math.min(skill.files.length, downloaded));
  });
  const percentage = computed(() =>
    Math.floor((files.value * 100) / row().skill.files.length)
  );

  return { state, files, percentage };
}
