import type {
  FakeFile,
  FakeRepository,
} from "../../src/core/testing/fake-github";
import { skillMarkdown } from "../../src/core/testing/skill-fixtures";

export interface DevRepository extends FakeRepository {
  repository: string;
  trouble?: "slow" | "offline" | "flaky" | "limited";
}

type Files = Record<string, FakeFile>;
// What each Skill is for, by its name.
type Skills = Record<string, string>;

export const devTools = "acme/dev-tools";
const editorial = "paperplane/editorial";
const dataLab = "orbit/data-lab";
const operations = "fieldnotes/operations";
const engineering =
  "northstar/engineering-standards-and-architecture-review-workflows";

const librarySkills: Record<string, Skills> = {
  [devTools]: {
    "api-contracts":
      "Compare an API change with the clients that depend on it.",
    "bug-reproduction":
      "Turn a bug report into the shortest steps that show it.",
    changelog: "Write a changelog entry from merged pull requests.",
    "code-review": "Review a change for risky code and missing tests.",
    "dependency-audit":
      "List outdated packages and what upgrading would break.",
    "test-plan": "Plan the tests a change needs before anyone writes them.",
  },
  [editorial]: {
    "copy-edit":
      "Fix grammar and tighten sentences without changing the voice.",
    "fact-check": "Find the claims in a draft and check each one.",
    "headline-lab": "Suggest ten headlines and say who each one is for.",
    newsletter: "Turn this week’s notes into a short newsletter.",
    "style-guide": "Check a draft against the house style.",
  },
  [dataLab]: {
    "chart-picker": "Choose a chart that suits the data and the question.",
    "csv-cleanup": "Fix headers, dates and duplicates in a CSV file.",
    "query-review": "Check a SQL query for slow joins and wrong totals.",
    "survey-summary": "Group free-text survey answers into themes.",
  },
  [operations]: {
    handover: "Write a handover for whoever picks up the work next.",
    "incident-report": "Turn an incident timeline into a clear report.",
    "meeting-notes": "Pull decisions and owners out of a transcript.",
    onboarding: "Draft a first-week plan for a new team member.",
    retrospective: "Prepare a retrospective from the last two weeks.",
  },
  [engineering]: {
    "architecture-map": "Draw how the services in a repository fit together.",
    "migration-plan": "Break a risky migration into steps that can be undone.",
    "performance-budget":
      "Set limits for load time and report what exceeds them.",
    "review-cross-platform-compatibility-and-release-readiness":
      "Check that a release works on Windows, macOS and Linux, including installers, file paths, keyboard shortcuts and upgrades from earlier versions.",
  },
};

export function instructions(name: string, about: string, body = "") {
  return skillMarkdown(
    `name: ${name}\ndescription: ${about}`,
    `# ${name}\n\n${about}\n\n1. Read what you were given.\n2. Ask about anything that is missing.\n${body}`
  );
}

// Most real Skills bring more than SKILL.md, so some of these do too.
function skillFiles(skills: Skills): Files {
  const files: Files = {};

  for (const [index, [name, about]] of Object.entries(skills).entries()) {
    files[`${name}/SKILL.md`] = instructions(name, about);

    if (index % 2 === 0) {
      files[`${name}/references/checklist.md`] = "# Checklist\n\n- Audience\n";
    }

    if (index % 3 === 0) {
      files[`${name}/scripts/preview.py`] = "print('Preview')\n";
    }
  }

  return files;
}

function revised(repository: string, ...names: string[]): Files {
  const skills = librarySkills[repository];

  if (!skills) {
    throw new Error(repository);
  }

  const files = skillFiles(skills);

  for (const name of names) {
    const about = skills[name];

    if (!about) {
      throw new Error(name);
    }

    files[`${name}/SKILL.md`] = instructions(
      name,
      about,
      "3. Finish with a short summary.\n"
    );
  }

  return files;
}

/** Initial revisions, before the first check for updates. */
export const libraryRepositories: DevRepository[] = Object.entries(
  librarySkills
).map(([repository, skills]) => ({ repository, files: skillFiles(skills) }));

/** Publish before the initial check so Updates opens with decisions to make. */
export const seenRevisions: DevRepository[] = [
  {
    repository: devTools,
    trouble: "slow",
    files: revised(devTools, "api-contracts", "changelog", "code-review"),
  },
  {
    repository: editorial,
    files: revised(editorial, "headline-lab", "style-guide"),
  },
  {
    repository: dataLab,
    files: Object.fromEntries(
      Object.entries(revised(dataLab)).filter(
        ([path]) => path !== "query-review/SKILL.md"
      )
    ),
  },
];

/** The first manual check discovers these. */
export const unseenRevisions: DevRepository[] = [
  { repository: operations, files: revised(operations, "retrospective") },
];

const exampleSkills: Skills = {
  "budget-tracker": "Track spending against a monthly budget.",
  "invoice-checker": "Compare invoices with purchase orders.",
  "pdf-tools": "Fill in, merge and split PDF files.",
  "reading-list": "Sort saved articles by how soon they matter.",
  slides: "Turn rough notes into a short slide deck.",
  "travel-planner": "Plan a trip and list what still needs booking.",
};

function manyFiles(skills: Skills): Files {
  const files = skillFiles(skills);

  for (const name of Object.keys(skills)) {
    for (let page = 1; page <= 6; page++) {
      files[`${name}/references/page-${page}.md`] = `# Page ${page}\n`;
    }
  }

  return files;
}

/** Repositories for exercising Add Skills without a network connection. */
export const addableRepositories: DevRepository[] = [
  {
    repository: "acme/examples",
    files: {
      ...skillFiles(exampleSkills),
      "budget-tracker/scripts/import/transactions.py":
        "import csv, sys\nfor row in csv.reader(sys.stdin): print(row)\n",
      "budget-tracker/references/accounts.md":
        "# Accounts\n\nGroup expenses by account.\n",
      "budget-tracker/templates/month.csv": "Date,Account,Amount\n",
    },
  },
  {
    repository: "acme/choices",
    files: {
      ...skillFiles({ outline: "Outline a document before writing it." }),
      "short/summary/SKILL.md": instructions("summary", "Sum up in a line."),
      "long/summary/SKILL.md": instructions("summary", "Sum up in a page."),
      "malformed/SKILL.md": "This file has no name or description.\n",
      // The Library has one from paperplane/editorial.
      "copy-edit/SKILL.md": instructions("copy-edit", "Another copy editor."),
    },
  },
  { repository: "acme/empty", files: { "README.md": "# Nothing here yet\n" } },
  {
    repository: "acme/unusable",
    files: {
      "drafts/SKILL.md": "This file has no name or description.\n",
      "shouting/SKILL.md": instructions("SHOUTING", "Its name isn’t allowed."),
    },
  },
  {
    repository: "acme/private",
    private: true,
    files: skillFiles({ "salary-bands": "Look up the band for a role." }),
  },
  {
    repository: "acme/slow",
    trouble: "slow",
    files: manyFiles({
      "photo-archive": "Name and sort photos by what is in them.",
      "podcast-notes": "Write show notes with timestamps.",
      "video-captions": "Write captions for a video.",
    }),
  },
  {
    repository: "acme/flaky",
    trouble: "flaky",
    files: skillFiles({ "recipe-scaler": "Scale a recipe up or down." }),
  },
  { repository: "acme/limited", trouble: "limited", files: {} },
  { repository: "acme/offline", trouble: "offline", files: {} },
  {
    repository: "acme/huge",
    truncated: true,
    files: skillFiles({ everything: "Too many files to look through." }),
  },
];
