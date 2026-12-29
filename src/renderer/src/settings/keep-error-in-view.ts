import { nextTick, type Ref } from "vue";

// At high zoom a long error may not fit alongside the focused control.
export async function keepErrorInView(
  error: Readonly<Ref<HTMLElement | null>>,
  control: Element | null
) {
  await nextTick();

  if (!control || document.activeElement !== control) {
    return;
  }

  error.value?.scrollIntoView?.({ block: "nearest" });
  control.scrollIntoView?.({ block: "nearest" });
}
