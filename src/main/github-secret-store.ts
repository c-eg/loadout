import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { safeStorage } from "electron";
import type { SecretStore } from "../core";
import { renameWithTransientLockRetry } from "../core/storage/atomic-rename";
import { removeWithTransientLockRetry } from "../core/storage/remove-with-retry";

export function gitHubSecretStore(dataDir: string): SecretStore {
  const path = join(dataDir, "github.enc");
  const linux = process.platform === "linux";

  async function isAvailable() {
    // Electron 45 only exposes the selected Linux backend for the synchronous API.
    // Refuse basic_text and unknown providers even if encryption reports available.
    if (linux) {
      return (
        ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(
          safeStorage.getSelectedStorageBackend()
        ) && safeStorage.isEncryptionAvailable()
      );
    }
    return safeStorage.isAsyncEncryptionAvailable();
  }

  async function requireKeychain() {
    if (!(await isAvailable()))
      throw new Error("Secure storage is unavailable.");
  }

  return {
    isAvailable,
    async read() {
      let encrypted: Buffer;
      try {
        encrypted = await readFile(path);
      } catch (error) {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return undefined;
        throw error;
      }
      await requireKeychain();
      return linux
        ? safeStorage.decryptString(encrypted)
        : (await safeStorage.decryptStringAsync(encrypted)).result;
    },
    async write(secret) {
      await requireKeychain();
      const encrypted = linux
        ? safeStorage.encryptString(secret)
        : await safeStorage.encryptStringAsync(secret);
      const staging = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(staging, encrypted, { mode: 0o600, flag: "wx" });
        await renameWithTransientLockRetry(staging, path, {
          overwrite: "replace",
        });
      } finally {
        await removeWithTransientLockRetry(staging, { force: true });
      }
    },
    remove: () => removeWithTransientLockRetry(path, { force: true }),
  };
}
