import type { LinkedSource } from "../core/api";

export function describeSourceLocation({
  repository,
  path,
}: Pick<LinkedSource, "repository" | "path">): string {
  return path === "" ? repository : `the ${path} folder of ${repository}`;
}

const ownerPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const repoPattern = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

export function isGitHubRepository(owner: string, repo: string): boolean {
  return ownerPattern.test(owner) && repoPattern.test(repo);
}

// GitHub supplies the repository's canonical html_url even for nested Skills.
// Check it against the recorded owner/repo before appending any folder.
export function gitHubSourceUrl({
  repository,
  url,
  path,
  branch,
}: LinkedSource): string | undefined {
  if (
    typeof repository !== "string" ||
    typeof path !== "string" ||
    typeof branch !== "string" ||
    url !== `https://github.com/${repository}`
  )
    return;
  const [owner = "", repo = "", extra] = repository.split("/");
  if (extra !== undefined || !isGitHubRepository(owner, repo)) return;
  if (path === "") return url;
  const segments = [branch, ...path.split("/")];
  if (segments.some((part) => !part || part === "." || part === "..")) return;
  return `${url}/tree/${segments.map(encodeURIComponent).join("/")}`;
}
