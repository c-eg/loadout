import type {
  GitHubCliSetup,
  GitHubStatus,
} from "../../../shared/loadout-bridge";

export function isSetup(
  status: GitHubStatus | GitHubCliSetup
): status is GitHubCliSetup {
  return ["missing", "outdated", "signed-out"].includes(status.kind);
}

export function setupTitle(setup: GitHubCliSetup): string {
  switch (setup.kind) {
    case "missing":
      return "Loadout can’t find GitHub CLI";
    case "outdated":
      return `GitHub CLI ${setup.version} is too old`;
    case "signed-out":
      return "GitHub CLI isn’t signed in to github.com";
  }
}
