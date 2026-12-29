import { nextTick, onMounted, onUnmounted, ref, type Ref } from "vue";

function canObserve() {
  return !!window.IntersectionObserver && !!window.ResizeObserver;
}

// Brings a new notification into view, and says when the user can read it.
export function useToastVisibility(
  element: Readonly<Ref<HTMLElement | null>>,
  urgent: () => boolean
) {
  const inView = ref(!canObserve());
  // Whether a screen reader would hear text that is added to it now.
  const liveRegionReady = ref(false);

  onMounted(async () => {
    const item = element.value;
    const region = item?.parentElement;

    if (!canObserve() || !region) {
      liveRegionReady.value = true;

      return;
    }

    if (urgent()) {
      liveRegionReady.value = true;
    }

    // At high zoom a single message can exceed the stack. Count time when
    // as much of it as fits is visible, allowing for subpixel rounding.
    let observer: IntersectionObserver | undefined;
    const sizes = new ResizeObserver(() => {
      observer?.disconnect();
      const height = item.getBoundingClientRect().height;
      const visible = Math.min(height, region.getBoundingClientRect().height);

      if (!visible) {
        inView.value = false;

        return;
      }

      const threshold = (0.99 * visible) / height;
      observer = new IntersectionObserver(
        (entries) => {
          // Chromium has rendered the empty status by the first observation,
          // even for an offscreen toast. Until then show its text immediately
          // outside the live region, without announcing it twice.
          liveRegionReady.value = true;
          const entry = entries.at(-1);

          if (entry) {
            inView.value = entry.intersectionRatio >= threshold;
          }
        },
        { root: region, threshold }
      );
      observer.observe(item);
    });
    sizes.observe(region);
    sizes.observe(item);
    onUnmounted(() => {
      sizes.disconnect();
      observer?.disconnect();
    });
    await nextTick();

    if (!region.matches(":focus-within, :hover")) {
      element.value?.scrollIntoView({ block: "nearest" });
    }
  });

  return { inView, liveRegionReady };
}
