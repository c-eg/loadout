import { createApp, ref } from "vue";
import App from "./App.vue";
import { modalCountKey } from "./dialogs/modal-state";
import { loadoutBridgeKey } from "./loadout-bridge";
import { createToasts, toastsKey } from "./toasts";
import "./styles.css";

createApp(App)
  .provide(modalCountKey, ref(0))
  .provide(loadoutBridgeKey, window.loadout)
  .provide(toastsKey, createToasts())
  .mount("#app");
