import vue from "@vitejs/plugin-vue";
import { defineConfig } from "electron-vite";
import { windowIcon } from "./scripts/window-icon";

export default defineConfig({
  main: { plugins: [windowIcon] },
  preload: {
    build: {
      rolldownOptions: {
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    plugins: [vue()],
  },
});
