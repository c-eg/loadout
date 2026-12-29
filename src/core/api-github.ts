// The part of the API about GitHub and the Sources there. Import it from api.ts.

/**
 * Whether Loadout has a GitHub account to use. "unavailable" means this launch
 * uses other GitHub endpoints, which must never get a token. "needs-attention"
 * means Loadout is still connected to the account, but can't use it.
 */
export type GitHubStatus =
  | { kind: "unavailable" }
  | { kind: "disconnected" }
  | { kind: "connected"; login: string }
  | ({ kind: "needs-attention"; login: string } & GitHubConnectionProblem);

export interface GitHubConnectionProblem {
  message: string;
  /** Whether signing in to GitHub CLI again can fix the problem. */
  signIn: boolean;
}

/**
 * What the user has to do about GitHub CLI before Loadout can connect to it.
 */
export type GitHubCliSetup =
  | { kind: "missing" }
  | { kind: "outdated"; version: string }
  | { kind: "signed-out" };

export interface GitHubConnection {
  /**
   * Says what Loadout last knew about the connection, without asking GitHub or
   * GitHub CLI.
   */
  getGitHubStatus(): Promise<GitHubStatus>;
  /**
   * Connects to whichever account is active in GitHub CLI. Returns what the
   * user has to do first if GitHub CLI isn't ready. Leaves an existing
   * connection as it is.
   */
  connectGitHub(): Promise<GitHubStatus | GitHubCliSetup>;
  /**
   * Looks at GitHub CLI and the connected account again, to find out whether
   * Loadout can use them now.
   */
  retryGitHub(): Promise<GitHubStatus>;
  /** Forgets the connected account. Leaves GitHub CLI signed in. */
  disconnectGitHub(): Promise<GitHubStatus>;
  /**
   * Calls the listener whenever the status changes, even if the user did
   * nothing. A request can find out that Loadout can't use the account, or that
   * it can again. Returns a way to stop listening.
   */
  onGitHubStatusChange(listener: (status: GitHubStatus) => void): () => void;
}

export class PublicRepositoryNotFound extends Error {
  constructor(
    readonly repository: string,
    /**
     * Whether a GitHub CLI connection could tell if the repository is a private
     * one.
     */
    readonly canConnect: boolean
  ) {
    super(`There's no public GitHub repository at ${repository}.`);
  }
}

/** Loadout can't use one Source for now. The others still work. */
export class SourceUnavailableError extends Error {}

/** An organization needs the user to authorize GitHub CLI for it first. */
export class GitHubSsoError extends SourceUnavailableError {
  constructor(
    message: string,
    /**
     * Where the user can authorize GitHub CLI. Absent if GitHub gave no address
     * of its own.
     */
    readonly url?: string
  ) {
    super(message);
  }
}
