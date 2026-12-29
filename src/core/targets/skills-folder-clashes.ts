import type { PlatformPath } from "node:path";
import type { BuiltInTargetId, TargetPause, TargetReference } from "../api";
import type { HostEnvironment } from "../host-environment";
import type {
  ResolvedBuiltInTarget,
  SkillsFolderEnvVar,
} from "./built-in-target-presets";
import {
  createFolderLocationResolver,
  isKeyInside,
  keysOverlap,
  type FolderLocation,
  type FolderLocationResolver,
  type RealPathKey,
} from "./real-folder-location";

type OverlapRelation = "same" | "inside" | "contains";

interface Overlap {
  relation: OverlapRelation;
  other: TargetReference;
  sharedFolder: string;
  viaLink: boolean;
  otherEnvVar?: SkillsFolderEnvVar;
}

interface ResolvedTargetFolder {
  id: BuiltInTargetId;
  name: string;
  location: FolderLocation;
  realSkillsFolder?: FolderLocation;
  activeEnvVar?: SkillsFolderEnvVar;
}

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });
const disjunction = new Intl.ListFormat("en", { type: "disjunction" });

function resolveActiveEnvVar(
  target: ResolvedBuiltInTarget,
  location: FolderLocation,
  resolver: FolderLocationResolver
): SkillsFolderEnvVar | undefined {
  const override = target.paths.skillsFolderEnvOverride;

  if (!override) {
    return undefined;
  }

  return location.lexicalKey ===
    resolver.toLexicalKey(override.defaultSkillsFolder)
    ? undefined
    : override.envVar;
}

function formatRecoveryGuidance(
  targetEnvVar: SkillsFolderEnvVar | undefined,
  overlaps: readonly Overlap[]
): string {
  const envVars = [
    ...new Set(
      [targetEnvVar, ...overlaps.map((overlap) => overlap.otherEnvVar)].filter(
        (envVar): envVar is SkillsFolderEnvVar => envVar !== undefined
      )
    ),
  ];
  const viaLink = overlaps.some((overlap) => overlap.viaLink);
  const affected = overlaps.length === 1 ? "both AI tools" : "these AI tools";

  let action: string;

  if (envVars.length > 0 && viaLink) {
    action = `Change or unset ${disjunction.format(envVars)} and restart Loadout, or remove or repoint the folder link`;
  } else if (envVars.length > 0) {
    action = `Change or unset ${disjunction.format(envVars)}, then restart Loadout`;
  } else if (viaLink) {
    action = "Remove or repoint the folder link";
  } else {
    action = "Point them at different folders";
  }

  return `${action}. Loadout will automatically apply your saved choices for ${affected}.`;
}

// Keep the error text and the path boundaries shown in the UI in sync.
function pauseExplanation(
  ...explanationParts: TargetPause["explanationParts"]
) {
  return {
    explanationParts,
    explanation: explanationParts
      .map((part) => (typeof part === "string" ? part : part.path))
      .join(""),
  };
}

function formatOverlapExplanation(
  target: ResolvedTargetFolder,
  overlaps: readonly Overlap[]
) {
  const same = overlaps.filter((overlap) => overlap.relation === "same");
  const contains = overlaps.filter(
    (overlap) => overlap.relation === "contains"
  );
  const inside = overlaps.filter((overlap) => overlap.relation === "inside");
  const pronoun = overlaps.length === 1 ? "either" : "any of them";

  const clauses: TargetPause["explanationParts"] = [];

  function addClause(text: string, path: string, suffix = "") {
    if (clauses.length) {
      clauses.push("; ");
    }

    clauses.push(text, { path });

    if (suffix) {
      clauses.push(suffix);
    }
  }

  const [firstSame] = same;

  if (firstSame) {
    const names = conjunction.format([
      target.name,
      ...same.map((overlap) => overlap.other.name),
    ]);
    const verb = same.length === 1 ? "both use" : "all use";
    addClause(`${names} ${verb} `, firstSame.sharedFolder);
  }

  const [inner] = contains;

  if (inner && contains.length === 1) {
    addClause(
      `${inner.other.name}'s Skills Folder is inside ${target.name}'s (`,
      inner.sharedFolder,
      ")"
    );
  } else if (inner) {
    const names = conjunction.format(
      contains.map((overlap) => overlap.other.name)
    );
    addClause(
      `${names} have Skills Folders inside ${target.name}'s (`,
      inner.sharedFolder,
      ")"
    );
  }

  for (const outer of inside) {
    addClause(
      `${target.name}'s Skills Folder is inside ${outer.other.name}'s (`,
      outer.sharedFolder,
      ")"
    );
  }

  const recovery = formatRecoveryGuidance(target.activeEnvVar, overlaps);

  return pauseExplanation(
    ...clauses,
    `, so Loadout won't add Skills to ${pronoun} until they point at different folders. ${recovery}`
  );
}

function classifyOverlap(
  target: ResolvedTargetFolder,
  candidate: ResolvedTargetFolder,
  sharedDisplayFolderFor: (entry: ResolvedTargetFolder) => string,
  paths: PlatformPath
): { relation: OverlapRelation; sharedFolder: string } | undefined {
  if (target.location.realKey === candidate.location.realKey) {
    return {
      relation: "same",
      sharedFolder: sharedDisplayFolderFor(target),
    };
  }

  if (isKeyInside(target.location.realKey, candidate.location.realKey, paths)) {
    return {
      relation: "contains",
      sharedFolder: sharedDisplayFolderFor(target),
    };
  }

  if (isKeyInside(candidate.location.realKey, target.location.realKey, paths)) {
    return {
      relation: "inside",
      sharedFolder: sharedDisplayFolderFor(candidate),
    };
  }

  return undefined;
}

function sharedDisplayFolderByLocation(
  resolvedTargets: readonly ResolvedTargetFolder[]
): (entry: ResolvedTargetFolder) => string {
  const canonicalDisplayByLocation = new Map<RealPathKey, string>();

  for (const target of resolvedTargets) {
    if (!canonicalDisplayByLocation.has(target.location.realKey)) {
      canonicalDisplayByLocation.set(
        target.location.realKey,
        target.location.displayPath
      );
    }
  }

  return (target) =>
    canonicalDisplayByLocation.get(target.location.realKey) ??
    target.location.displayPath;
}

async function sandboxClashCheck(
  sandboxDir: string,
  targets: readonly ResolvedTargetFolder[],
  resolver: FolderLocationResolver
) {
  const { paths } = resolver;
  // A link replacing the sandbox itself must not move the boundary.
  const parent = await resolver.resolve(paths.dirname(sandboxDir));
  const root = resolver.toLexicalKey(
    paths.join(parent.realKey, paths.basename(sandboxDir))
  );
  const realFolders = targets.flatMap(
    (target) => target.realSkillsFolder ?? []
  );

  return ({
    name,
    location,
  }: ResolvedTargetFolder): TargetPause | undefined => {
    const outside = !isKeyInside(
      root,
      resolver.toLexicalKey(location.realKey),
      paths
    );
    const overlap = realFolders.find((folder) =>
      keysOverlap(folder.realKey, location.realKey, paths)
    );

    if (!outside && !overlap) {
      return;
    }

    const folder = overlap?.displayPath ?? location.displayPath;

    return {
      kind: "sandbox-folder-clash",
      otherTargets: [],
      sharedFolder: folder,
      ...pauseExplanation(
        overlap
          ? `${name}'s sandbox folder overlaps a real Skills Folder (`
          : `${name}'s Skills Folder points outside the development sandbox (`,
        { path: folder },
        "). Check folder links and AI tool settings before managing Skills here."
      ),
    };
  };
}

export async function detectSkillsFolderClashes(
  targets: readonly ResolvedBuiltInTarget[],
  host: HostEnvironment,
  dataDir: string
): Promise<ReadonlyMap<BuiltInTargetId, TargetPause>> {
  const resolver = await createFolderLocationResolver(host);
  const dataFolder = await resolver.resolve(dataDir);
  const resolvedTargets: ResolvedTargetFolder[] = await Promise.all(
    targets.map(async (target) => {
      const [location, realSkillsFolder] = await Promise.all([
        resolver.resolve(target.paths.skillsFolder),
        target.paths.realSkillsFolder
          ? resolver.resolve(target.paths.realSkillsFolder)
          : undefined,
      ]);
      const activeEnvVar = resolveActiveEnvVar(target, location, resolver);

      return {
        id: target.preset.id,
        name: target.preset.name,
        location,
        realSkillsFolder,
        ...(activeEnvVar ? { activeEnvVar } : {}),
      };
    })
  );

  const sandboxClash = host.sandboxTargetsDir
    ? await sandboxClashCheck(host.sandboxTargetsDir, resolvedTargets, resolver)
    : undefined;
  const sharedDisplayFolderFor = sharedDisplayFolderByLocation(resolvedTargets);
  const clashes = new Map<BuiltInTargetId, TargetPause>();

  for (const target of resolvedTargets) {
    // A Library-only install also writes to a real Skills Folder if it
    // points into the profile, even when all Target copies are sandboxed.
    const realDataClash =
      target.realSkillsFolder &&
      keysOverlap(
        target.realSkillsFolder.realKey,
        dataFolder.realKey,
        resolver.paths
      );

    if (
      realDataClash ||
      keysOverlap(target.location.realKey, dataFolder.realKey, resolver.paths)
    ) {
      clashes.set(target.id, {
        kind: "data-folder-clash",
        otherTargets: [],
        sharedFolder: dataFolder.displayPath,
        ...pauseExplanation(
          `${target.name}'s ${realDataClash ? "real " : ""}Skills Folder overlaps Loadout's data folder (`,
          { path: dataFolder.displayPath },
          "). Point the Skills Folder elsewhere before changing the Library."
        ),
      });
      continue;
    }

    const overlaps: Overlap[] = [];

    for (const candidate of resolvedTargets) {
      if (candidate.id === target.id) {
        continue;
      }

      const match = classifyOverlap(
        target,
        candidate,
        sharedDisplayFolderFor,
        resolver.paths
      );

      if (!match) {
        continue;
      }

      const viaLink = !keysOverlap(
        target.location.lexicalKey,
        candidate.location.lexicalKey,
        resolver.paths
      );
      const otherEnvVar = candidate.activeEnvVar;
      overlaps.push({
        ...match,
        other: { id: candidate.id, name: candidate.name },
        viaLink,
        ...(otherEnvVar ? { otherEnvVar } : {}),
      });
    }

    const [firstOverlap] = overlaps;

    if (!firstOverlap) {
      const pause = sandboxClash?.(target);

      if (pause) {
        clashes.set(target.id, pause);
      }

      continue;
    }

    clashes.set(target.id, {
      kind: "skills-folder-clash",
      otherTargets: overlaps.map((overlap) => overlap.other),
      sharedFolder: firstOverlap.sharedFolder,
      ...formatOverlapExplanation(target, overlaps),
    });
  }

  return clashes;
}
