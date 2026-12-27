import type {
  GitHubCliSetup,
  GitHubStatus,
} from "../../../shared/loadout-bridge";

export interface SetupGuidance {
  title: string;
  // What the user has to do before trying again.
  install: boolean;
  signIn: boolean;
}

// Undefined if GitHub CLI needs nothing.
export function describeSetup(
  status: GitHubStatus | GitHubCliSetup
): SetupGuidance | undefined {
  switch (status.kind) {
    case "missing":
      return {
        title: "Loadout can’t find GitHub CLI",
        install: true,
        signIn: true,
      };
    case "outdated":
      return {
        title: `GitHub CLI ${status.version} is too old`,
        install: true,
        signIn: false,
      };
    case "signed-out":
      return {
        title: "GitHub CLI isn’t signed in to github.com",
        install: false,
        signIn: true,
      };
    default:
      return undefined;
  }
}
