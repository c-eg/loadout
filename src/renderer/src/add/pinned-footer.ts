import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

// Keep keyboard focus above the pinned footer, however tall its text makes it.
// One that would hide much of the page goes below it instead.
export function usePinnedFooter(foot: Readonly<Ref<HTMLElement | null>>) {
  const pinned = ref(true);

  onMounted(() => {
    const footer = foot.value;
    const main = footer?.closest("main");

    if (!footer || !main || !window.ResizeObserver) {
      return;
    }

    const observer = new ResizeObserver(() => {
      const height = footer.offsetHeight;
      pinned.value = height * 2 <= main.clientHeight;
      main.style.setProperty(
        "--foot-height",
        pinned.value ? `${height}px` : "0px"
      );
    });
    observer.observe(footer);
    observer.observe(main);
    onBeforeUnmount(() => {
      observer.disconnect();
      main.style.removeProperty("--foot-height");
    });
  });

  return pinned;
}
