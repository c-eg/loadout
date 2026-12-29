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

export interface Announcement {
  source: symbol;
  id: symbol;
  message: string;
}

type Message = string | (() => string);
const announceKey: InjectionKey<(source: symbol, message?: Message) => void> =
  Symbol("announce");

export function provideAnnouncer(modalOpen: Readonly<Ref<boolean>>) {
  const pending = shallowReactive(new Map<symbol, Message>());
  const announcements = shallowRef<Announcement[]>([]);

  // Give the empty region (or the shell leaving its inert state) a paint
  // before publishing. Sources can still withdraw messages in the meantime.
  const ready = shallowRef(false);
  watch(
    modalOpen,
    (open, _, onCleanup) => {
      ready.value = false;

      if (open) {
        return;
      }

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
    if (!ready.value || !pending.size) {
      return;
    }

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

    if (current.some((entry) => entry.source === source)) {
      announcements.value = current.filter((entry) => entry.source !== source);
    }
  });

  return announcements;
}

// Each caller owns one replaceable message. Clearing a transient state or
// unmounting its owner also withdraws feedback held behind a modal.
export function useAnnouncement(state?: () => string | undefined) {
  const publish = inject(announceKey);

  if (!publish) {
    throw new Error("The app announcer has not been provided.");
  }

  const source = Symbol();

  if (state) {
    watch(state, (message) => publish(source, message), { immediate: true });
  }

  onScopeDispose(() => publish(source));

  return (message?: Message) => publish(source, message);
}
