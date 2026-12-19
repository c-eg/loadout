import { expect } from "vitest";

export function politeRegion() {
  const regions = document.querySelectorAll('[aria-live="polite"]');
  expect(regions).toHaveLength(1);
  return regions[0]!;
}

export function observeAnnouncements() {
  const region = politeRegion();
  const messages: string[] = [];
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of change.addedNodes)
        if (node.textContent) messages.push(node.textContent);
    }
  });
  observer.observe(region, { childList: true, subtree: true });
  return messages;
}
