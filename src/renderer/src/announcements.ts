import {
  inject,
  onScopeDispose,
  provide,
  shallowReactive,
  shallowRef,
  toValue,
  watch,
  watchPostEffect,
  type InjectionKey,
  type Ref,
} from "vue";

interface Announcement {
  source: symbol;
  id: symbol;
  message: string;
}

type DialogAnnouncement = (
  element: HTMLDialogElement | null,
  message?: string
) => void;
type Message = string | (() => string);
const dialogKey: InjectionKey<DialogAnnouncement> =
  Symbol("announcementDialog");
const announceKey: InjectionKey<(source: symbol, message?: Message) => void> =
  Symbol("announce");

export function provideAnnouncer(modalOpen: Readonly<Ref<boolean>>) {
  const announcementDialog = shallowRef<HTMLDialogElement | null>(null);
  const pending = shallowReactive(new Map<symbol, Message>());
  const announcements = shallowRef<Announcement[]>([]);

  const dialogSource = Symbol("dialog");
  provide(dialogKey, (element, message) => {
    announcementDialog.value = element;
    announcements.value = message
      ? [{ source: dialogSource, id: Symbol(), message }]
      : [];
  });

  // Give the empty region (or the shell leaving its inert state) a paint
  // before publishing. Sources can still withdraw messages in the meantime.
  const ready = shallowRef(false);
  watch(
    modalOpen,
    (open, _, onCleanup) => {
      ready.value = false;
      if (open) return;
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          ready.value = true;
        });
      });
      onCleanup(() => cancelAnimationFrame(frame));
    },
    { immediate: true, flush: "sync" }
  );

  // Keep independent changes together, with only the latest per source.
  watchPostEffect(() => {
    if (!ready.value || !pending.size) return;
    announcements.value = Array.from(pending, ([source, message]) => ({
      source,
      id: Symbol(),
      message: toValue(message),
    }));
    pending.clear();
  });

  provide(announceKey, (source, message) => {
    if (message) {
      pending.set(source, message);
      return;
    }
    pending.delete(source);
    const current = announcements.value;
    if (current.some((entry) => entry.source === source))
      announcements.value = current.filter((entry) => entry.source !== source);
  });
  return { announcements, announcementDialog };
}

// A native modal makes the shell inert. Move the same empty live region
// inside it while ordinary feedback stays queued until dismissal.
export function useDialogAnnouncement(
  dialog: Readonly<Ref<HTMLDialogElement | null>>,
  message: () => string
) {
  const destination = inject(dialogKey);
  if (!destination) throw new Error("The app announcer has not been provided.");
  watch(dialog, (element) => destination(element));
  watch(message, (value) => {
    if (dialog.value) destination(dialog.value, value);
  });
  onScopeDispose(() => {
    destination(null);
  });
}

// Each caller owns one replaceable message. Clearing a transient state or
// unmounting its owner also withdraws feedback held behind a modal.
export function useAnnouncement(state?: () => string | undefined) {
  const publish = inject(announceKey);
  if (!publish) throw new Error("The app announcer has not been provided.");
  const source = Symbol();
  const announce = (message?: Message) => publish(source, message);
  if (state) watch(state, announce, { immediate: true });
  onScopeDispose(() => announce());
  return announce;
}
