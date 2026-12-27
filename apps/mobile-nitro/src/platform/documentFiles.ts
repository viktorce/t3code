import { t3Platform } from "./native.ts";

/**
 * The documents file `name`, or `undefined`. Earlier builds kept these in the cache directory,
 * which the OS can purge, so a file still there is moved once.
 */
export async function readDocument(name: string): Promise<string | undefined> {
  const platform = t3Platform();
  const text = await platform.readDocumentFile(name);
  if (text !== undefined) return text;
  const cached = await platform.readCacheFile(name);
  if (cached === undefined) return undefined;
  // After a failed move the caller's next write saves what it read here, or the next launch retries.
  await platform
    .writeDocumentFile(name, cached)
    .then(() => platform.removeCacheFiles(name))
    .catch(() => undefined);
  return cached;
}
