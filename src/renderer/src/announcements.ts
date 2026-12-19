import {
  inject,
  onScopeDispose,
  provide,
  shallowReactive,
  shallowRef,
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

const announceKey: InjectionKey<(source: symbol, message?: string) => void> =
  Symbol("announce");

export function provideAnnouncer(modalOpen: Readonly<Ref<boolean>>) {
  const pending = shallowReactive(new Map<symbol, string>());
  const announcements = shallowRef<Announcement[]>([]);

  // Wait for the shell to mount and dialogs to settle. Keep independent
  // changes together, but only the latest state of each source still applies.
  watchPostEffect(() => {
    if (modalOpen.value || !pending.size) return;
    announcements.value = Array.from(pending, ([source, message]) => ({
      source,
      id: Symbol(),
      message,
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
  return announcements;
}

// Each caller owns one replaceable message. Clearing a transient state or
// unmounting its owner also withdraws feedback held behind a modal.
export function useAnnouncement(state?: () => string | undefined) {
  const publish = inject(announceKey);
  if (!publish) throw new Error("The app announcer has not been provided.");
  const source = Symbol();
  const announce = (message?: string) => publish(source, message);
  if (state) watch(state, announce, { immediate: true });
  onScopeDispose(() => announce());
  return announce;
}
