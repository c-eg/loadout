import { z } from "zod";
import {
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";
import { removeWithTransientLockRetry } from "../storage/remove-with-retry";

export function isLogin(value: unknown): value is string {
  return typeof value === "string" && /^\w[\w-]{0,99}$/.test(value);
}

const savedLoginSchema = z.object({
  login: z.custom<string>(isLogin).optional(),
});

// Which GitHub CLI account the user connected. Loadout never saves its token.
export interface SavedGitHubLogin {
  read(): Promise<string | undefined>;
  save(login: string): Promise<void>;
  forget(): Promise<void>;
}

// Puts this message in place of a file system error, whose own words mean nothing
// to the user.
function rethrowAs(message: string) {
  return (cause: unknown): never => {
    throw new Error(message, { cause });
  };
}

export function openGitHubConnectionFile(path: string): SavedGitHubLogin {
  return {
    async read() {
      try {
        const saved = await readJsonFileIfIntact(path, savedLoginSchema, {});

        return saved.login;
      } catch (error) {
        return rethrowAs("Loadout couldn't read your GitHub CLI connection.")(
          error
        );
      }
    },
    save: (login) =>
      writeJsonFileAtomically(path, { login }).catch(
        rethrowAs("Loadout couldn't save your GitHub CLI connection.")
      ),
    forget: () =>
      removeWithTransientLockRetry(path, { force: true }).catch(
        rethrowAs("Loadout couldn't remove your GitHub CLI connection.")
      ),
  };
}
