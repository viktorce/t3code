import { PastedTextAttachmentSource } from "@t3tools/contracts/chatAttachment";
import type { PickedAttachment } from "app-t3uikit";
import * as Schema from "effect/Schema";

import { t3Platform } from "../platform/native.ts";

export const SavedDraftAttachment = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["image", "video", "file"]),
  path: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
  thumbnailPath: Schema.String,
  source: Schema.optionalKey(PastedTextAttachmentSource),
});

/**
 * Puts the files of a saved message or draft where the OS cannot purge them.
 * Other drafts end with the app, so theirs stay where the OS can reclaim them.
 */
export async function keepAttachmentFiles(
  attachments: ReadonlyArray<PickedAttachment>,
): Promise<void> {
  const paths = attachments.flatMap(({ path, thumbnailPath }) =>
    thumbnailPath === "" ? [path] : [path, thumbnailPath],
  );
  // One that could not be kept is still used from the cache directory.
  await Promise.allSettled(paths.map(async (path) => t3Platform().keepCacheFile(path)));
}

/** Deletes the attachments' files. */
export function discardAttachmentFiles(attachments: ReadonlyArray<PickedAttachment>): void {
  for (const attachment of attachments) {
    void t3Platform()
      .removeCacheFiles(attachment.path)
      .catch(() => undefined);
    if (attachment.thumbnailPath !== "") {
      void t3Platform()
        .removeCacheFiles(attachment.thumbnailPath)
        .catch(() => undefined);
    }
  }
}
