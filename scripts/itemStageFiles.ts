/**
 * #380 — files under <uploads>/items that no staged Document row points at.
 * A staged Item retired by the backfill, or a Document re-pointed to another
 * Item, leaves its old copy behind; the runtime mirror removes those itself
 * (removeItemDocumentFiles, applyStagedFileMoves). Only ever staged copies:
 * the legacy files live under <uploads>/products and <uploads>/inventory-items.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";

export async function strayStagedFiles(uploadsPath: string, staged: Array<{ itemId: string; storedName: string }>) {
  const root = path.join(uploadsPath, "items");
  const wanted = new Set(staged.map((doc) => path.join(root, path.basename(doc.itemId), path.basename(doc.storedName))));
  const strays: string[] = [];
  for (const dir of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    for (const file of await readdir(path.join(root, dir.name))) {
      const full = path.join(root, dir.name, file);
      if (!wanted.has(full)) strays.push(full);
    }
  }
  return strays;
}
