import { onBeforeUnmount, shallowRef, watch, type Ref } from "vue";
import type { Destination, ScreenId } from "../../../shared/loadout-bridge";
import { useModalOpen } from "../dialogs/modal-state";
import { useLoadoutBridge } from "../loadout-bridge";

// Where the tray or a notification asked to go. Switching screens unmounts the
// current dialog, so this keeps the latest request until the user finishes the
// decision, unless they navigate away first.
export function useRequestedDestination(
  currentScreen: Readonly<Ref<ScreenId>>,
  follow: (destination: Destination) => Promise<void>
) {
  const { onNavigate } = useLoadoutBridge();
  const modalOpen = useModalOpen();
  const pending = shallowRef<Destination>();

  onBeforeUnmount(
    onNavigate((destination) => {
      pending.value = destination;
    })
  );
  watch(currentScreen, () => {
    pending.value = undefined;
  });
  watch(
    [pending, modalOpen],
    ([destination, blocked]) => {
      if (!destination || blocked) {
        return;
      }

      pending.value = undefined;
      void follow(destination);
    },
    { flush: "post" }
  );
}
