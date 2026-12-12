import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { render, screen, waitFor, within } from "@testing-library/vue";
import { describe, expect, it } from "vitest";
import { useCoreSandbox } from "../../../core/testing/core-sandbox";
import type { LoadoutBridge } from "../../../shared/loadout-bridge";
import App from "../App.vue";
import { loadoutBridgeKey } from "../loadout-bridge";

const sandbox = useCoreSandbox();

function launchBridge(
  ...foldersChosenInPicker: (string | undefined)[]
): LoadoutBridge {
  return {
    ...sandbox.launchEngine(),
    chooseFolder: () => Promise.resolve(foldersChosenInPicker.shift()),
  };
}

function renderLoadout(bridge: LoadoutBridge = launchBridge()) {
  return render(App, {
    global: { provide: { [loadoutBridgeKey as symbol]: bridge } },
  });
}

describe("Targets screen", () => {
  it("lists detected AI tools separately from read-only undetected tools, with their skills folders", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
    await mkdir(join(sandbox.homeDir, ".codex"));

    renderLoadout();

    const detected = await screen.findByRole("region", {
      name: "Detected on this computer",
    });
    const others = screen.getByRole("region", {
      name: "Other supported AI tools",
    });
    expect(within(detected).getByText("Claude Code")).toBeInTheDocument();
    expect(
      within(detected).getByText(join(sandbox.homeDir, ".claude", "skills"))
    ).toBeInTheDocument();
    expect(
      within(detected).getByRole("switch", { name: "Enable Claude Code" })
    ).not.toBeChecked();
    expect(
      within(detected).getByText(
        "Also read by Cursor, GitHub Copilot, Gemini CLI, Devin / Windsurf, and OpenCode."
      )
    ).toBeInTheDocument();
    expect(within(others).getByText("Cursor")).toBeInTheDocument();
    expect(within(others).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(others).queryByText("Claude Code")).not.toBeInTheDocument();
  });

  it("enables a detected Target and keeps it enabled after loadout restarts", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
    const user = userEvent.setup();
    const { unmount } = renderLoadout();

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Enable Claude Code",
    });
    expect(claudeCodeSwitch).not.toBeChecked();
    await user.click(claudeCodeSwitch);
    expect(await screen.findByText("Claude Code is now enabled.")).toHaveRole(
      "status"
    );
    expect(claudeCodeSwitch).toBeChecked();
    unmount();
    renderLoadout();

    expect(
      await screen.findByRole("switch", { name: "Enable Claude Code" })
    ).toBeChecked();
  });

  it("leaves the switch as it was and explains why when a choice cannot be saved", async () => {
    await mkdir(join(sandbox.homeDir, ".claude"));
    const user = userEvent.setup();
    renderLoadout({
      ...launchBridge(),
      setTargetEnabled: () => Promise.reject(new Error("the disk is full")),
    });

    const claudeCodeSwitch = await screen.findByRole("switch", {
      name: "Enable Claude Code",
    });
    await user.click(claudeCodeSwitch);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't save your choice for Claude Code: the disk is full"
    );
    expect(claudeCodeSwitch).not.toBeChecked();
  });

  it("explains why when loadout cannot look for AI tools", async () => {
    renderLoadout({
      ...launchBridge(),
      listTargets: () => Promise.reject(new Error("permission denied")),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't look for AI tools on this computer: permission denied"
    );
    expect(
      screen.queryByText("Looking for AI tools on this computer…")
    ).not.toBeInTheDocument();
  });
});

describe("Custom Targets", () => {
  it("adds a folder chosen in the native folder picker as a named, enabled Target that is still listed after loadout restarts", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const user = userEvent.setup();
    const { unmount } = renderLoadout(launchBridge(folder));

    await user.click(
      await screen.findByRole("button", { name: "Add Custom Target" })
    );
    const form = screen.getByRole("form", { name: "Add Custom Target" });
    expect(within(form).getByText(folder)).toBeInTheDocument();
    const nameInput = within(form).getByRole("textbox", { name: "Name" });
    expect(nameInput).toHaveFocus();
    await user.type(nameInput, "My Tool");
    await user.click(within(form).getByRole("button", { name: "Save Target" }));

    expect(
      await screen.findByText("My Tool was added and is enabled.")
    ).toHaveRole("status");
    const customTargets = screen.getByRole("region", {
      name: "Custom Targets",
    });
    expect(within(customTargets).getByText(folder)).toBeInTheDocument();
    expect(
      within(customTargets).getByRole("switch", { name: "Enable My Tool" })
    ).toBeChecked();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    unmount();
    renderLoadout();

    expect(
      await screen.findByRole("switch", { name: "Enable My Tool" })
    ).toBeChecked();
  });

  it("explains why a custom Target can't be saved and saves it once the name and folder are fixed", async () => {
    const claudeCodeSkillsDir = await sandbox.createFolder(
      "home",
      ".claude",
      "skills"
    );
    const myToolFolder = await sandbox.createFolder("my-tool", "skills");
    const user = userEvent.setup();
    renderLoadout(launchBridge(claudeCodeSkillsDir, myToolFolder));

    await user.click(
      await screen.findByRole("button", { name: "Add Custom Target" })
    );
    const form = screen.getByRole("form", { name: "Add Custom Target" });
    await user.click(within(form).getByRole("button", { name: "Save Target" }));

    const nameInput = within(form).getByRole("textbox", { name: "Name" });
    const chooseFolderButton = within(form).getByRole("button", {
      name: "Choose a different folder…",
    });
    await waitFor(() => expect(nameInput).toBeInvalid());
    expect(nameInput).toHaveAccessibleDescription("Give this Target a name.");
    expect(chooseFolderButton).toHaveAccessibleDescription(
      "Claude Code already uses this folder."
    );
    const customTargets = screen.getByRole("region", {
      name: "Custom Targets",
    });
    expect(within(customTargets).queryByRole("switch")).not.toBeInTheDocument();

    await user.type(nameInput, "My Tool");
    await user.click(chooseFolderButton);
    expect(within(form).getByText(myToolFolder)).toBeInTheDocument();
    expect(chooseFolderButton).not.toHaveAccessibleDescription();
    await user.click(within(form).getByRole("button", { name: "Save Target" }));

    expect(
      await screen.findByText("My Tool was added and is enabled.")
    ).toBeInTheDocument();
    expect(within(customTargets).getByText(myToolFolder)).toBeInTheDocument();
  });

  it("adds nothing when the folder picker or the form is cancelled", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const user = userEvent.setup();
    renderLoadout(launchBridge(undefined, folder));

    const addButton = await screen.findByRole("button", {
      name: "Add Custom Target",
    });
    await user.click(addButton);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    await user.click(addButton);
    const form = await screen.findByRole("form", { name: "Add Custom Target" });
    await user.type(
      within(form).getByRole("textbox", { name: "Name" }),
      "My Tool"
    );
    await user.click(within(form).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add Custom Target" })
    ).toHaveFocus();
    const savedTargets = await sandbox.launchEngine().listTargets();
    expect(savedTargets.filter((target) => target.kind === "custom")).toEqual(
      []
    );
  });

  it("explains why and keeps the form open when a custom Target cannot be saved", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const user = userEvent.setup();
    renderLoadout({
      ...launchBridge(folder),
      addCustomTarget: () => Promise.reject(new Error("the disk is full")),
    });

    await user.click(
      await screen.findByRole("button", { name: "Add Custom Target" })
    );
    const form = screen.getByRole("form", { name: "Add Custom Target" });
    await user.type(
      within(form).getByRole("textbox", { name: "Name" }),
      "My Tool"
    );
    await user.click(within(form).getByRole("button", { name: "Save Target" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't save this Target: the disk is full"
    );
    expect(
      within(form).getByRole("button", { name: "Save Target" })
    ).toBeEnabled();
  });

  it("explains why when the folder picker cannot be opened", async () => {
    const user = userEvent.setup();
    renderLoadout({
      ...launchBridge(),
      chooseFolder: () => Promise.reject(new Error("no display")),
    });

    await user.click(
      await screen.findByRole("button", { name: "Add Custom Target" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "loadout couldn't open the folder picker: no display"
    );
  });

  it("disables a custom Target and keeps it disabled after loadout restarts", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    await sandbox
      .launchEngine()
      .addCustomTarget({ name: "My Tool", skillsDir: folder });
    const user = userEvent.setup();
    const { unmount } = renderLoadout();

    await user.click(
      await screen.findByRole("switch", { name: "Enable My Tool" })
    );

    expect(await screen.findByText("My Tool is now disabled.")).toHaveRole(
      "status"
    );
    unmount();
    renderLoadout();
    expect(
      await screen.findByRole("switch", { name: "Enable My Tool" })
    ).not.toBeChecked();
  });

  it("removes a custom Target without touching its folder, and it stays removed after loadout restarts", async () => {
    const folder = await sandbox.createFolder("my-tool", "skills");
    const notes = join(folder, "notes.md");
    await writeFile(notes, "keep me", "utf8");
    await sandbox
      .launchEngine()
      .addCustomTarget({ name: "My Tool", skillsDir: folder });
    const user = userEvent.setup();
    const { unmount } = renderLoadout();

    await user.click(
      await screen.findByRole("button", { name: "Remove My Tool" })
    );

    expect(
      await screen.findByText(
        "My Tool was removed. Its folder and files were left untouched."
      )
    ).toHaveRole("status");
    expect(screen.queryByText(folder)).not.toBeInTheDocument();
    expect(await readFile(notes, "utf8")).toBe("keep me");
    unmount();
    renderLoadout();

    const customTargets = await screen.findByRole("region", {
      name: "Custom Targets",
    });
    expect(
      within(customTargets).getByText(
        "Add any folder on this computer that an AI tool reads Skills from."
      )
    ).toBeInTheDocument();
    expect(
      within(customTargets).queryByText("My Tool")
    ).not.toBeInTheDocument();
  });
});
