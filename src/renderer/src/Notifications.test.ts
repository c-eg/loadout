import userEvent from "@testing-library/user-event";
import { fireEvent, screen, within } from "@testing-library/vue";
import { nextTick } from "vue";
import { afterEach, expect, it, vi } from "vitest";
import { useCoreSandbox } from "../../core/testing/core-sandbox";
import { pdfToolsFiles } from "../../core/testing/skill-fixtures";
import { openSkill } from "./testing/loadout-queries";
import { renderLoadout } from "./testing/render-loadout";

const sandbox = useCoreSandbox();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function notificationRegion() {
  return screen.queryByRole("region", { name: "Notifications" });
}

it("keeps the empty stack mounted without a landmark and distinguishes each severity by shape", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  await screen.findByRole("heading", { name: "Set up Loadout" });
  expect(notificationRegion()).toBeNull();
  let stack: HTMLElement | undefined;
  const icons = new Set<string>();
  for (const kind of ["success", "info", "warning", "error"] as const) {
    notify({ id: kind, kind, message: `A ${kind} message` });
    await nextTick();
    stack ??= screen.getByRole("region", { name: "Notifications" });
    expect(notificationRegion()).toBe(stack);
    const dismiss = within(stack).getByRole("button", {
      name: `Dismiss notification: A ${kind} message`,
    });
    const icon = [...stack.querySelectorAll("svg")].find(
      (element) => !dismiss.contains(element)
    );
    expect(icon).toBeVisible();
    expect(icon).toHaveAttribute("aria-hidden", "true");
    icons.add(icon!.innerHTML);
    await fireEvent.click(dismiss);
    expect(notificationRegion()).toBeNull();
    expect(stack).toBeInTheDocument();
  }
  expect(icons.size).toBe(4);
});

it("offers keyboard actions without taking focus and restarts the timer for a replacement", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  const user = userEvent.setup();
  const skip = await screen.findByRole("button", {
    name: "Skip for now",
  });
  skip.focus();
  const run = vi.fn<() => void>();
  const notice = {
    id: "sync",
    kind: "warning",
    message: "Offline",
    action: { label: "Retry", run },
  } as const;
  notify(notice);
  await nextTick();
  expect(skip).toHaveFocus();
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  await user.keyboard("{Enter}");
  expect(run).toHaveBeenCalledOnce();
  expect(skip).toHaveFocus();
  vi.useFakeTimers();
  notify({ id: "sync", kind: "info", message: "Connected" });
  await nextTick();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await vi.advanceTimersByTimeAsync(3500);
  notify({ id: "sync", kind: "success", message: "Synced" });
  await vi.advanceTimersByTimeAsync(3999);
  expect(screen.getByText("Synced")).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(screen.queryByText("Synced")).toBeNull();
});

it("keeps focus in a replacement without an action and expires it after focus leaves", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  const skip = await screen.findByRole("button", {
    name: "Skip for now",
  });
  vi.useFakeTimers();
  skip.focus();
  notify({
    id: "sync",
    kind: "error",
    message: "Offline",
    action: { label: "Retry", run: vi.fn<() => void>() },
  });
  await nextTick();
  screen.getByRole("button", { name: "Retry" }).focus();
  notify({ id: "sync", kind: "success", message: "Synced" });
  await vi.advanceTimersByTimeAsync(5000);
  expect(
    screen.getByRole("button", { name: "Dismiss notification: Synced" })
  ).toHaveFocus();
  skip.focus();
  await vi.advanceTimersByTimeAsync(4000);
  expect(screen.queryByText("Synced")).toBeNull();
  expect(skip).toHaveFocus();
});

it("announces an identical repeat without moving focus or adding another toast", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  await screen.findByRole("heading", { name: "Set up Loadout" });
  const notice = { id: "sync", kind: "success", message: "Synced" } as const;
  notify(notice);
  const region = within(
    await screen.findByRole("region", { name: "Notifications" })
  );
  await region.findByText("Synced");
  const dismiss = region.getByRole("button");
  dismiss.focus();
  const announced = vi.fn<MutationCallback>();
  const changes = new MutationObserver(announced);
  changes.observe(region.getByRole("status"), {
    childList: true,
    characterData: true,
    subtree: true,
  });
  notify(notice);
  await nextTick();
  changes.disconnect();
  expect(announced).toHaveBeenCalled();
  expect(region.getByRole("status")).toHaveTextContent("Synced");
  expect(dismiss).toHaveFocus();
});

it("only counts displayed time, pausing while hovered, focused or hidden", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  await screen.findByRole("heading", { name: "Set up Loadout" });
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  for (const kind of ["warning", "error", "success", "info"] as const) {
    notify({ id: kind, kind, message: kind });
  }
  await nextTick();
  const region = within(screen.getByRole("region", { name: "Notifications" }));
  await vi.advanceTimersByTimeAsync(3999);
  expect(region.getByText("success")).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(region.queryByText("success")).toBeNull();
  const message = region.getByText("info");
  await vi.advanceTimersByTimeAsync(1000);
  const close = region.getAllByRole("button")[2]!;
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.hover(message);
  await vi.advanceTimersByTimeAsync(5000);
  close.focus();
  await user.unhover(message);
  await vi.advanceTimersByTimeAsync(5000);
  expect(close).toHaveFocus();
  close.blur();
  hidden.mockReturnValue(true);
  await fireEvent(document, new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(5000);
  hidden.mockReturnValue(false);
  await fireEvent(document, new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(2999);
  expect(message).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(message).not.toBeInTheDocument();
  expect(region.getByText("warning")).toBeVisible();
  expect(region.getByText("error")).toBeVisible();
});

async function openLibraryWithSkill() {
  await sandbox.installSkill("acme/pdf-tools", pdfToolsFiles, []);
  const { notify } = renderLoadout(sandbox.launchEngine());
  const page = await openSkill(userEvent.setup(), "pdf-tools");
  const remove = within(page).getByRole("button", {
    name: /^Remove from Library/,
  });
  return { notify, remove };
}

it("leaves longer to use an action before it goes", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  await screen.findByRole("heading", { name: "Set up Loadout" });
  vi.useFakeTimers();
  notify({
    id: "turned-on",
    kind: "success",
    message: "Turned on 40 Skills.",
    action: { label: "Undo", run: vi.fn<() => void>() },
  });
  await vi.advanceTimersByTimeAsync(9999);
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("stays once its action is used, until something settles it", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  const skip = await screen.findByRole("button", { name: "Skip for now" });
  vi.useFakeTimers();
  const run = vi.fn<() => void>();
  notify({
    id: "added",
    kind: "success",
    message: "Added 2 Skills",
    action: { label: "Undo", dismissOnRun: false, run },
  });
  await vi.advanceTimersByTimeAsync(9000);
  const undo = screen.getByRole("button", { name: "Undo" });
  undo.focus();
  await fireEvent.click(undo);
  expect(run).toHaveBeenCalledOnce();
  // It can fail, and the user has to go and see why before they try again.
  skip.focus();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(undo).toBeVisible();
  notify({ id: "added", kind: "success", message: "Added 3 Skills" });
  await vi.advanceTimersByTimeAsync(4000);
  expect(screen.queryByText("Added 3 Skills")).toBeNull();
});

it("preserves remaining toast time across a modal confirmation", async () => {
  const { notify, remove } = await openLibraryWithSkill();
  vi.useFakeTimers();
  notify({ id: "sync", kind: "info", message: "Synced" });
  await nextTick();
  await vi.advanceTimersByTimeAsync(1500);
  const message = screen.getByText("Synced");
  remove.focus();
  await fireEvent.click(remove);
  const dialog = screen.getByRole("alertdialog");
  await vi.advanceTimersByTimeAsync(6000);
  expect(message).toBeVisible();
  await fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(remove).toHaveFocus();
  await vi.advanceTimersByTimeAsync(2499);
  expect(message).toBeVisible();
  await vi.advanceTimersByTimeAsync(1);
  expect(message).not.toBeInTheDocument();
});

it("presents and announces only the latest deferred status and error once after Escape", async () => {
  const { notify, remove } = await openLibraryWithSkill();
  const user = userEvent.setup();
  await user.click(remove);
  expect(screen.getByRole("alertdialog")).toHaveAttribute("open");
  const announcements: string[] = [];
  const changes = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      if (
        target instanceof Element &&
        target.matches('[role="status"], [role="alert"]') &&
        addedNodes.length
      )
        announcements.push(target.textContent);
    }
  });
  changes.observe(document.body, { childList: true, subtree: true });
  notify({ id: "sync", kind: "info", message: "Outdated" });
  await nextTick();
  notify({ id: "sync", kind: "success", message: "Synced" });
  notify({ id: "fetch", kind: "error", message: "Offline" });
  await nextTick();
  expect(notificationRegion()).toBeNull();
  expect(announcements).toEqual([]);
  await user.keyboard("{Escape}");
  const region = screen.getByRole("region", { name: "Notifications" });
  expect(within(region).getByRole("status")).toHaveTextContent("Synced");
  expect(within(region).getByRole("alert")).toHaveTextContent("Offline");
  changes.disconnect();
  expect(announcements).toEqual(["Synced", "Offline"]);
});

it("limits visible notifications, replaces duplicates in place and promotes queued messages on dismissal", async () => {
  const { notify } = renderLoadout(sandbox.launchEngine());
  const skip = await screen.findByRole("button", {
    name: "Skip for now",
  });
  for (const id of ["A", "B", "C", "D"])
    notify({ id, kind: "warning", message: id });
  notify({ id: "B", kind: "error", message: "New B" });
  notify({ id: "D", kind: "info", message: "New D" });
  await nextTick();
  const region = within(screen.getByRole("region", { name: "Notifications" }));
  expect(region.queryByText("New D")).toBeNull();
  expect(region.getByRole("alert")).toHaveTextContent("New B");
  expect(region.queryByText("B")).toBeNull();
  const dismiss = region.getAllByRole("button", {
    name: /^Dismiss notification: /,
  });
  expect(dismiss).toHaveLength(3);
  skip.focus();
  dismiss[0]!.focus();
  await fireEvent.keyDown(dismiss[0]!, { key: "Escape" });
  expect(region.queryByText("A")).toBeNull();
  expect(region.getByText("New D")).toBeVisible();
  expect(region.queryByText("D")).toBeNull();
  expect(dismiss[1]).toHaveFocus();
  await fireEvent.click(dismiss[1]!);
  expect(region.queryByRole("alert")).toBeNull();
  expect(dismiss[2]).toHaveFocus();
  const user = userEvent.setup();
  await user.keyboard("{Enter}{Escape}");
  expect(region.queryByRole("button")).toBeNull();
  expect(skip).toHaveFocus();
});
