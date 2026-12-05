import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { readFrontMatter, type VersionKey } from "./front-matter.ts";

/**
 * Writes a workspace Markdown file. Refuses text whose front matter lacks this
 * build's version under `versionKey` (`format` unless the file names its own,
 * such as `league.md`'s `league`), so every file the tool writes can be read
 * back. With `exclusive`, an existing file is left alone and EEXIST is thrown.
 */
export async function writeWorkspaceFile(
  path: string,
  text: string,
  opts: { exclusive?: boolean; versionKey?: VersionKey } = {},
): Promise<void> {
  readFrontMatter(basename(path), text, opts.versionKey ?? "format");
  await writeFile(path, text, opts.exclusive ? { flag: "wx" } : {});
}

/**
 * Writes a `.gitignore` in `dir`, which keeps local files out of a repository.
 * Git reads it as it is, so it carries no format version.
 */
export async function writeGitignore(
  dir: string,
  ...patterns: string[]
): Promise<void> {
  await writeFile(join(dir, ".gitignore"), `${patterns.join("\n")}\n`);
}

/**
 * Writes a league-facing output (the plain text, style pages, style images).
 * These are pasted or posted as they are, so they carry no format version.
 */
export async function writeOutput(
  path: string,
  content: string | Uint8Array,
): Promise<void> {
  await writeFile(path, content);
}
