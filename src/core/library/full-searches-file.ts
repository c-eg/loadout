import { z } from "zod";
import type { FullSearch } from "../api";
import { isValidSkillName } from "../skills/skill-inspector";
import {
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";

const fullSearchesSchema: z.ZodType<FullSearch[]> = z.array(
  z.object({
    repository: z.string(),
    skillNames: z.array(z.string().refine(isValidSkillName)),
  })
);

export function openFullSearchesFile(path: string) {
  return {
    read: () => readJsonFileIfIntact(path, fullSearchesSchema, []),
    save: (searches: FullSearch[]) =>
      writeJsonFileAtomically(path, searches, {
        retryDelaysMs: [20, 50, 100],
      }),
  };
}

export type FullSearchesFile = ReturnType<typeof openFullSearchesFile>;
