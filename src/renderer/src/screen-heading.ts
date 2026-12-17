// A heading can receive focus after navigation or removal of a control.
// Keep ordinary clicks on it from taking focus away from a dismissed menu.
export function focusScreenHeading(heading: HTMLElement | null) {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
  if (document.activeElement !== heading) {
    heading.removeAttribute("tabindex");
    return;
  }
  heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), {
    once: true,
  });
}
