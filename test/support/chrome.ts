import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { Capture, Chrome } from "../../src/index.ts";

/**
 * A Chrome that's found and renders each page as the text "image of", the
 * page's file name and its first 40 characters, so a test can tell which
 * page and render it came from. `failing` names a page file it fails on, with
 * "the page crashed". Each run's pages are in `runs`.
 */
export function fakeChrome(failing?: string): Chrome & { runs: string[][] } {
  const runs: string[][] = [];
  return {
    runs,
    find: async () => "/opt/fake/chrome",
    async capture(pages) {
      runs.push(pages);
      const captures: Capture[] = [];
      for (const page of pages) {
        if (basename(page) === failing) {
          captures.push({ why: "the page crashed" });
          continue;
        }
        const html = await readFile(page, "utf8");
        captures.push({
          png: new TextEncoder().encode(
            `image of ${basename(page)}: ${html.slice(0, 40)}`,
          ),
        });
      }
      return captures;
    },
  };
}
