import { onScopeDispose, ref, watch, type Ref } from "vue";

type MenuElementRef = Readonly<Ref<HTMLElement | null>>;

// A menu that opens from `button`, closes on Escape or a choice, and is
// dismissed by a click or focus elsewhere.
export function useDismissibleMenu(
  button: MenuElementRef,
  menu: MenuElementRef
) {
  const open = ref(false);

  function isInMenu(node: EventTarget | null) {
    return (
      node instanceof Node &&
      [button.value, menu.value].some((part) => part?.contains(node))
    );
  }

  // Escape or a choice hands focus back to the menu button.
  function closeAndRestoreFocus() {
    open.value = false;
    button.value?.focus();
  }

  // Focus stays wherever the user moved it, unless that left it nowhere.
  function dismiss() {
    open.value = false;
    setTimeout(() => {
      if (document.activeElement === document.body) {
        button.value?.focus();
      }
    });
  }

  // Also catches clicks that move no focus, such as on a scrollbar.
  function dismissOnClickElsewhere(event: PointerEvent) {
    if (!isInMenu(event.target)) {
      dismiss();
    }
  }

  function dismissOnFocusElsewhere(event: FocusEvent) {
    if (open.value && !isInMenu(event.relatedTarget)) {
      dismiss();
    }
  }

  function stopListening() {
    document.removeEventListener("pointerdown", dismissOnClickElsewhere);
  }

  watch(open, (isOpen) => {
    if (isOpen) {
      document.addEventListener("pointerdown", dismissOnClickElsewhere);
    } else {
      stopListening();
    }
  });
  onScopeDispose(stopListening);

  return { open, closeAndRestoreFocus, dismiss, dismissOnFocusElsewhere };
}
