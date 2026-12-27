// The part of the API about GitHub. Import it from api.ts.

export type GitHubStatus =
  // This launch uses other GitHub endpoints, which must never get a token.
  | { kind: "unavailable" }
  | { kind: "disconnected" }
  | { kind: "connected"; login: string }
  // Still connected to the account, but Loadout can't use it.
  | { kind: "needs-attention"; login: string; message: string };

// What the user has to do about GitHub CLI before Loadout can connect to it.
export type GitHubCliSetup =
  | { kind: "missing" }
  | { kind: "outdated"; version: string }
  | { kind: "signed-out" };

export interface GitHubConnection {
  getGitHubStatus(): Promise<GitHubStatus>;
  // To whichever account is active in GitHub CLI.
  connectGitHub(): Promise<GitHubStatus | GitHubCliSetup>;
  // Looks at GitHub CLI and the connected account again.
  retryGitHub(): Promise<GitHubStatus>;
  // Leaves GitHub CLI signed in.
  disconnectGitHub(): Promise<GitHubStatus>;
}

export class PublicRepositoryNotFound extends Error {
  constructor(
    readonly repository: string,
    // Whether a GitHub CLI connection could tell if it is a private one.
    readonly canConnect: boolean
  ) {
    super(`There's no public GitHub repository at ${repository}.`);
  }
}

// Loadout can't use one Source for now. The others still work.
export class SourceUnavailableError extends Error {}

// An organization needs the user to authorize GitHub CLI for it first.
export class GitHubSsoError extends SourceUnavailableError {
  constructor(
    message: string,
    // Where to do that. Absent if GitHub gave no address of its own.
    readonly url?: string
  ) {
    super(message);
  }
}
