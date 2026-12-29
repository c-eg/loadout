// Older ones can't choose between accounts.
export const oldestGitHubCli = { major: 2, minor: 40 };
export const oldestGitHubCliVersion = `${oldestGitHubCli.major}.${oldestGitHubCli.minor}`;

// Loadout shows this and copies it, but never runs it.
export const gitHubLoginCommand = "gh auth login --hostname github.com";

export const gitHubCliUrl = "https://cli.github.com/";

// The address, if it is a page on one of these hosts and nothing else.
function pageOn(hosts: string[], value: unknown): string | undefined {
  const url = typeof value === "string" ? URL.parse(value) : null;

  return url?.protocol === "https:" &&
    hosts.includes(url.host) &&
    !url.username &&
    !url.password
    ? url.href
    : undefined;
}

export function gitHubPage(value: unknown) {
  return pageOn(["github.com"], value);
}

export function gitHubOrCliPage(value: unknown) {
  return pageOn(["github.com", "cli.github.com"], value);
}
