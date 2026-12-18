import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import type { Plugin } from "vite";
import { windowIconFileName } from "../src/main/window-icon";

// Electron needs a raster image. Put the renderer's Fold on the Midnight Blue
// tile at build time so the window and Dock never depend on the system theme.
export const windowIcon: Plugin = {
  name: "loadout-window-icon",
  async buildStart() {
    const glyph = resolve("src/renderer/src/fold.svg");
    this.addWatchFile(glyph);
    const fold = await readFile(glyph, "utf8");
    const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1024" height="1024">
      <defs>
        <linearGradient id="midnight" x2="0.35" y2="1">
          <stop stop-color="#253047"/>
          <stop offset=".55" stop-color="#131926"/>
          <stop offset="1" stop-color="#090c14"/>
        </linearGradient>
        <radialGradient id="glow" cx=".6" cy=".7" r=".55">
          <stop stop-color="#3b82f6" stop-opacity=".24"/>
          <stop offset="1" stop-color="#3b82f6" stop-opacity="0"/>
        </radialGradient>
        <path id="tile" d="M12 0C22.5 0 24 1.5 24 12S22.5 24 12 24 0 22.5 0 12 1.5 0 12 0Z"/>
      </defs>
      <use href="#tile" fill="url(#midnight)"/>
      <use href="#tile" fill="url(#glow)"/>
      <style>
        .fold-stem { fill: #f0f7ff }
        .fold-foot { fill: #60a5fa }
      </style>
      ${fold}
    </svg>`;
    const image = new Resvg(tile, { font: { loadSystemFonts: false } });
    this.emitFile({
      type: "asset",
      fileName: windowIconFileName,
      source: image.render().asPng(),
    });
  },
};
