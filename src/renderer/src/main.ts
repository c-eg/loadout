import { createApp } from "vue";
import App from "./App.vue";
import { loadoutBridgeKey } from "./loadout-bridge";
import "./styles.css";

createApp(App).provide(loadoutBridgeKey, window.loadout).mount("#app");
