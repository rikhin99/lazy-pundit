import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import { stackedDocComments } from "../scripts/stacked-doc-comments.ts";

const ROOT = join(import.meta.dirname, "..");

// The pattern is the one `.claude/hooks/stacked-doc-comments.sh` runs after
// each Edit or Write, so the two can't drift (#180).
test("each doc comment sits on its own declaration, never stacked on another", async () => {
  const offences: string[] = [];
  for (const dir of ["src", "test", "scripts"]) {
    const entries = await readdir(join(ROOT, dir), {
      withFileTypes: true,
      recursive: true,
    });
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(".ts")) continue;
      const path = join(e.parentPath, e.name);
      const text = await readFile(path, "utf8");
      for (const line of stackedDocComments(text)) {
        offences.push(`${relative(ROOT, path)}:${line}`);
      }
    }
  }
  expect(offences).toEqual([]);
});
