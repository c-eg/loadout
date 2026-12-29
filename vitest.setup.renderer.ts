import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/vue";
import { afterEach } from "vitest";

// jsdom schedules frames with whichever setTimeout is current. A test that
// fakes timers could leave one waiting forever, for the rest of its file.
const { setTimeout: startTimer, clearTimeout: stopTimer } = globalThis;
window.requestAnimationFrame = (callback) =>
  Number(startTimer(() => callback(performance.now()), 16));
window.cancelAnimationFrame = (frame) => stopTimer(frame);

// jsdom has the element but no modal methods or Escape default action.
// Chromium smoke tests cover real Tab containment and background isolation.
if (!HTMLDialogElement.prototype.showModal) {
  const returnFocus = new WeakMap<HTMLDialogElement, HTMLElement>();
  HTMLDialogElement.prototype.showModal = function () {
    if (!this.isConnected) {
      throw new Error("Dialog is not mounted");
    }

    for (let host = this.parentElement; host; host = host.parentElement) {
      if (host.style.display === "none") {
        throw new Error("Cannot open a modal on a hidden screen");
      }
    }

    if (document.activeElement instanceof HTMLElement) {
      returnFocus.set(this, document.activeElement);
    }

    this.open = true;
    this.querySelector<HTMLElement>("[autofocus]")?.focus();
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;

    if (this.contains(document.activeElement)) {
      returnFocus.get(this)?.focus();
    }

    returnFocus.delete(this);
  };
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) {
      return;
    }

    const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");

    if (dialog?.dispatchEvent(new Event("cancel", { cancelable: true }))) {
      dialog.close();
    }
  });
}

afterEach(() => {
  cleanup();
});
