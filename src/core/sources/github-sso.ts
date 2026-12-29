import { gitHubPage } from "../../shared/github-cli";
import { GitHubSsoError } from "../api";

const ssoHeader = "x-github-sso";

// GitHub refuses an organization's repositories until the user has authorized
// GitHub CLI there, and says where in this header.
export function needsSso({ status, headers }: Response): boolean {
  return status === 403 && headers.has(ssoHeader);
}

export function explainSso(path: string, { headers }: Response) {
  // Every request that can need it starts with /repos/owner.
  const owner = path.split("/")[2];
  const [, url] = /\burl=([^;\s]+)/.exec(headers.get(ssoHeader) ?? "") ?? [];

  return new GitHubSsoError(
    `${owner} uses SAML single sign-on. Authorize GitHub CLI for it on GitHub, then try again.`,
    gitHubPage(url)
  );
}
