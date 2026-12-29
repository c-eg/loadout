import { expect } from "vitest";

// Let the shell paint before simulating input or taking over the clock.
export async function waitForAnnouncer() {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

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
      if (change.type === "characterData" && change.target.textContent) {
        messages.push(change.target.textContent);
      }

      for (const node of change.addedNodes) {
        if (node.textContent) {
          messages.push(node.textContent);
        }
      }
    }
  });
  observer.observe(region, {
    childList: true,
    characterData: true,
    subtree: true,
  });

  return messages;
}
