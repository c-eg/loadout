import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { messageOf } from "../../shared/error-message";
import { moveAside, moveBack } from "../storage/atomic-rename";
import { isMissingPathError } from "../storage/missing-path";
import {
  deleteContents,
  LostSaveError,
  readContents,
  type FolderContents,
} from "./folder-contents";
import { reasonOf, workingFolderFor } from "./working-folder";

// Deletes a folder only if it holds what is expected. Moves it aside to look
// again, so nothing saved during Windows lock retries is lost. Whatever is left
// goes back to where it was.
export async function removeFolderIf(
  parentFolder: string,
  name: string,
  isExpected: (contents: FolderContents) => boolean
): Promise<"removed" | "kept" | "missing"> {
  const liveFolder = join(parentFolder, name);
  const displacedFolder = workingFolderFor(parentFolder, name, "displaced");

  function isMissing() {
    return lstat(liveFolder).then(() => false, isMissingPathError);
  }

  if (await isMissing()) {
    return "missing";
  }

  const contents = await readContents(liveFolder).catch(() => undefined);

  if (!contents || !isExpected(contents)) {
    return "kept";
  }

  try {
    await moveAside(liveFolder, displacedFolder);
  } catch (error) {
    if (await isMissing()) {
      return "missing";
    }

    throw error;
  }

  let failure: unknown;

  try {
    const found = await readContents(displacedFolder);

    if (
      isExpected(found) &&
      (await deleteContents(displacedFolder, found, liveFolder))
    ) {
      return "removed";
    }
  } catch (error) {
    failure = error;
  }

  try {
    await moveBack(displacedFolder, liveFolder);
  } catch (error) {
    const lost = failure instanceof LostSaveError ? failure : undefined;

    if (isMissingPathError(error)) {
      if (lost) {
        throw lost;
      }

      return "missing";
    }

    throw new Error(
      `${lost ? `${lost.message} ` : ""}Could not put back ${liveFolder} (${messageOf(error)}). Original preserved at ${displacedFolder}.`,
      { cause: error }
    );
  }

  if (failure instanceof LostSaveError) {
    throw failure;
  }

  if (failure) {
    throw new Error(
      `Some files in ${liveFolder} can't be deleted (${reasonOf(failure)}).`,
      { cause: failure }
    );
  }

  return "kept";
}
