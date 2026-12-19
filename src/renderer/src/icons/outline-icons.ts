// Crisp Outline icons: 24×24 paths that OutlineIcon strokes at 1.75px.
function circle(x: number, y: number, radius: number): string {
  return `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0`;
}

export const outlineIcons = {
  library: [
    "M12 3 3 7.5l9 4.5 9-4.5Z",
    "m3 12 9 4.5 9-4.5",
    "m3 16.5 9 4.5 9-4.5",
  ],
  targets: [circle(12, 12, 9), circle(12, 12, 5), circle(12, 12, 1)],
  settings: [
    "M4 7h9",
    "M17 7h3",
    "M4 17h3",
    "M11 17h9",
    circle(15, 7, 2),
    circle(9, 17, 2),
  ],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  more: [circle(5, 12, 1), circle(12, 12, 1), circle(19, 12, 1)],
  check: ["m5 12 4.5 4.5L19 7"],
  add: ["M12 5v14", "M5 12h14"],
  clock: [circle(12, 12, 9), "M12 7v5l3 2"],
  branch: [circle(6, 18, 3), circle(18, 6, 3), "M6 3v12m12-6a9 9 0 0 1-9 9"],
  copy: [
    "M10 8h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z",
    "M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2",
  ],
  refresh: ["M20 12a8 8 0 1 1-2.34-5.66L20 8.5", "M20 4v4.5h-4.5"],
  update: [circle(12, 12, 9), "M12 16V8", "m8.5 11.5 3.5-3.5 3.5 3.5"],
  search: [circle(11, 11, 7), "m20 20-4-4"],
  close: ["M6 6l12 12", "M6 18 18 6"],
  "external-link": [
    "M14 4h6v6",
    "M20 4 11 13",
    "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  ],
  folder: [
    "M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z",
  ],
  trash: [
    "M4 7h16",
    "M9 7V4.5h6V7",
    "m6 7 1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12",
    "M10 11v6",
    "M14 11v6",
  ],
  "chevron-right": ["m9 6 6 6-6 6"],
  modified: ["M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16Z", "m13.5 6.5 4 4"],
  missing: [circle(12, 12, 9), "m5.6 5.6 12.8 12.8"],
  paused: [circle(12, 12, 9), "M10 9v6", "M14 9v6"],
  success: [circle(12, 12, 9), "m8 12 2.75 2.75L16 9.5"],
  info: [circle(12, 12, 9), "M12 8h.01", "M11 11h1v5h1"],
  error: [circle(12, 12, 9), "M9 9l6 6", "M15 9l-6 6"],
  warning: [
    "M10.3 4.2 2.6 17.5a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z",
    "M12 9.5v4",
    "M12 17h.01",
  ],
} satisfies Record<string, string[]>;

export type OutlineIconName = keyof typeof outlineIcons;
