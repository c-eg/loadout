// The part of the API about GitHub and the Sources there. Import it from api.ts.

export type GitHubStatus =
  // This launch uses other GitHub endpoints, which must never get a token.
  | { kind: "unavailable" }
  | { kind: "disconnected" }
  | { kind: "connected"; login: string }
  // Still connected to the account, but Loadout can't use it.
  | ({ kind: "needs-attention"; login: string } & GitHubConnectionProblem);

export interface GitHubConnectionProblem {
  message: string;
  // Whether signing in to GitHub CLI again can fix it.
  signIn: boolean;
}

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
  // A request can find out that Loadout can't use the account, or that it can
  // again. Returns a way to stop listening.
  onGitHubStatusChange(listener: (status: GitHubStatus) => void): () => void;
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
