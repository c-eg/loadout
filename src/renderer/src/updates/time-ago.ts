const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

export function timeAgo(at: number, now: number): string {
  const elapsed = Math.max(0, now - at);

  if (elapsed < minute) {
    return "just now";
  }

  if (elapsed < hour) {
    return relative.format(-Math.floor(elapsed / minute), "minute");
  }

  if (elapsed < day) {
    return relative.format(-Math.floor(elapsed / hour), "hour");
  }

  return relative.format(-Math.floor(elapsed / day), "day");
}
