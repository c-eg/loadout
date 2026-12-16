import type { LinkedSource } from "../core/api";

export function describeSourceLocation({
  repository,
  path,
}: Pick<LinkedSource, "repository" | "path">): string {
  return path === "" ? repository : `the ${path} folder of ${repository}`;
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
    !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
    url !== `https://github.com/${repository}`
  )
    return;
  if (!path) return url;
  const segments = [branch, ...path.split("/")];
  if (segments.some((part) => !part || part === "." || part === "..")) return;
  return `${url}/tree/${segments.map(encodeURIComponent).join("/")}`;
}
