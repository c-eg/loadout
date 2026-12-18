import { createApp } from "vue";
import App from "./App.vue";
import { loadoutBridgeKey } from "./loadout-bridge";
import { createToasts, toastsKey } from "./toasts";
import "./styles.css";

createApp(App)
  .provide(loadoutBridgeKey, window.loadout)
  .provide(toastsKey, createToasts())
  .mount("#app");
