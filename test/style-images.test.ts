import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  type Chrome,
  type Deps,
  draft,
  noChrome,
  publish,
  publishAll,
  status,
} from "../src/index.ts";
import { fakeChrome } from "./support/chrome.ts";
import {
  fearTheTurtle,
  listedLeagues,
  published,
  rankingsDir,
} from "./support/workspace.ts";

const NO_CHROME_NOTE =
  "No Chrome found, so no style images were made. Install Google Chrome or Chromium, or set CHROME to its binary; until then, open each style page in a browser and screenshot it.";

/** Fear The Turtle drafted at week 8, on a machine with `chrome`. */
async function drafted(chrome: Chrome) {
  const ws = await fearTheTurtle(8);
  const deps: Deps = { ...ws.deps, chrome };
  await draft(ws.dir, deps);
  const at = (file: string) => join(rankingsDir(ws.dir), file);
  return { dir: ws.dir, deps, at };
}

describe("style images", () => {
  test("publish writes a style image beside each style page, in one Chrome run", async () => {
    const chrome = fakeChrome();
    const { dir, deps, at } = await drafted(chrome);

    const result = await published(dir, deps);

    expect(result.images).toEqual([
      at("week-08.tabloid.png"),
      at("week-08.broadcast.png"),
    ]);
    expect(await readFile(at("week-08.tabloid.png"), "utf8")).toMatch(
      /^image of week-08\.tabloid\.html: <!doctype html>/,
    );
    expect(await readFile(at("week-08.broadcast.png"), "utf8")).toMatch(
      /^image of week-08\.broadcast\.html: /,
    );
    expect(chrome.runs).toEqual([
      [at("week-08.tabloid.html"), at("week-08.broadcast.html")],
    ]);
    expect(result.imageNotes).toEqual([]);
    expect(result.chromeNote).toBeUndefined();
  });

  test("with no Chrome, publish still publishes, says so once, and status reads the week as published", async () => {
    const { dir, deps, at } = await drafted(noChrome);

    const result = await published(dir, deps);

    expect(result.images).toEqual([]);
    expect(result.chromeNote).toBe(NO_CHROME_NOTE);
    expect(result.imageNotes).toEqual([]);
    expect(existsSync(at("week-08.published.md"))).toBe(true);
    expect(existsSync(at("week-08.tabloid.png"))).toBe(false);
    expect((await status(dir, deps)).draft?.publishState).toBe("published");
  });

  test("Chrome failing on one page names that page, writes the other image, and the publish stands", async () => {
    const { dir, deps, at } = await drafted(fakeChrome("week-08.tabloid.html"));

    const result = await published(dir, deps);

    expect(result.images).toEqual([at("week-08.broadcast.png")]);
    expect(result.imageNotes).toEqual([
      `Couldn't make the Tabloid page's style image: the page crashed. Open ${join("pundits", "rikhin", "2025", "week-08.tabloid.html")} in a browser and screenshot it.`,
    ]);
    expect(existsSync(at("week-08.tabloid.png"))).toBe(false);
    expect(existsSync(at("week-08.broadcast.png"))).toBe(true);
    expect((await status(dir, deps)).draft?.publishState).toBe("published");
  });

  test("an image that can't be written is a note naming its path, and the publish stands", async () => {
    const { dir, deps, at } = await drafted(fakeChrome());
    await mkdir(at("week-08.tabloid.png"));

    const result = await published(dir, deps);

    expect(result.images).toEqual([at("week-08.broadcast.png")]);
    const season = join("pundits", "rikhin", "2025");
    expect(result.imageNotes).toEqual([
      `Couldn't make the Tabloid page's style image: couldn't write ${join(season, "week-08.tabloid.png")}: it's a folder. Open ${join(season, "week-08.tabloid.html")} in a browser and screenshot it.`,
    ]);
  });

  test("a republish writes the images again", async () => {
    const { dir, deps, at } = await drafted(fakeChrome());
    await published(dir, deps);
    await writeFile(at("week-08.tabloid.png"), "the first edition's");

    await published(dir, deps);

    expect(await readFile(at("week-08.tabloid.png"), "utf8")).toMatch(
      /^image of week-08\.tabloid\.html: /,
    );
  });

  test("a republish that makes no image removes the last edition's, so none is posted by mistake", async () => {
    const { dir, deps, at } = await drafted(fakeChrome());
    await published(dir, deps);

    await published(dir, {
      ...deps,
      chrome: fakeChrome("week-08.tabloid.html"),
    });
    expect(existsSync(at("week-08.tabloid.png"))).toBe(false);

    await published(dir, { ...deps, chrome: noChrome });
    expect(existsSync(at("week-08.broadcast.png"))).toBe(false);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a republish whose style page can't be written leaves no last edition's image beside the pages it rewrote",
    async () => {
      const { dir, deps, at } = await drafted(fakeChrome());
      await published(dir, deps);
      // Still there, so the week reads published and this is a republish.
      await chmod(at("week-08.broadcast.html"), 0o444);

      await expect(publish(dir, deps)).rejects.toThrow(
        "couldn't write the Broadcast page",
      );

      expect(existsSync(at("week-08.tabloid.png"))).toBe(false);
      expect(existsSync(at("week-08.broadcast.png"))).toBe(false);
    },
  );

  test("a style image is not a published output: one removed leaves the week published, and publish --all skips it", async () => {
    const { deps: base, at } = await listedLeagues("only");
    const deps = { ...base, chrome: fakeChrome() };
    await draft(at("only"), deps);
    await published(at("only"), deps);
    await rm(join(rankingsDir(at("only")), "week-08.tabloid.png"));

    expect((await status(at("only"), deps)).draft?.publishState).toBe(
      "published",
    );
    const result = await publishAll(deps, { yes: true });
    expect(result.leagues.map((l) => l.outcome)).toEqual(["skipped"]);
  });

  test("publish --all with no Chrome gives the note once, not per league", async () => {
    const { deps, at } = await listedLeagues("first", "second");
    for (const slug of ["first", "second"]) await draft(at(slug), deps);

    const result = await publishAll(deps, { yes: true });

    expect(result.published.map((o) => o.outcome)).toEqual(["done", "done"]);
    expect(result.chromeNote).toBe(NO_CHROME_NOTE);
  });

  test("publish --all writes each league's style images and lists them", async () => {
    const { deps: base, at } = await listedLeagues("first", "second");
    const chrome = fakeChrome();
    const deps = { ...base, chrome };
    for (const slug of ["first", "second"]) await draft(at(slug), deps);

    const result = await publishAll(deps, { yes: true });

    expect(
      result.published.map((o) => o.outcome === "done" && o.result.images),
    ).toEqual(
      ["first", "second"].map((slug) =>
        ["tabloid", "broadcast"].map((style) =>
          join(rankingsDir(at(slug)), `week-08.${style}.png`),
        ),
      ),
    );
    expect(result.chromeNote).toBeUndefined();
  });
});
