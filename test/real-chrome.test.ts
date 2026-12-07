import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { systemChrome } from "../src/index.ts";

// Drives the real Chrome `systemChrome` finds in the usual places: skipped
// on a machine without one, required in CI.

const INDEX = pathToFileURL(join(import.meta.dirname, "../src/index.ts")).href;

/**
 * A Node child that captures `pages` with `systemChrome` and prints the
 * outcomes as JSON (each PNG in base64). Its own process, so an unhandled
 * rejection, even one after `capture` returns while Chrome closes, crashes
 * it with a non-zero exit instead of depending on when this run would see it.
 */
const CHILD = `
import { systemChrome } from ${JSON.stringify(INDEX)};
const [home, tmp, ...pages] = process.argv.slice(1);
const outcomes = await systemChrome({ home, tmp }).capture(pages);
console.log(JSON.stringify(outcomes.map((o) =>
  "png" in o ? { png: Buffer.from(o.png).toString("base64") } : o)));
`;

/** A temp HOME, a temp folder for Chrome's profile, and the three pages. */
async function pagesFolder() {
  const root = await mkdtemp(join(tmpdir(), "real-chrome-"));
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  await mkdir(home);
  await mkdir(tmp);
  const short = join(root, "short.html");
  const tall = join(root, "tall.html");
  await writeFile(
    short,
    '<!doctype html><meta charset="utf-8"><body style="margin:0"><p style="margin:0;height:40px">A short page.</p></body>',
  );
  // The block sits from 1800 to 1900 CSS px, outside the flow.
  await writeFile(
    tall,
    '<!doctype html><meta charset="utf-8"><body style="margin:0"><p style="margin:0;height:40px">A tall page.</p>' +
      '<div style="position:absolute;top:1800px;height:100px;width:10px;background:red"></div></body>',
  );
  return { home, tmp, short, tall, missing: join(root, "missing.html") };
}

function runChild(
  home: string,
  tmp: string,
  pages: string[],
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", CHILD, home, tmp, ...pages],
      { env: { ...process.env, HOME: home } },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

/** A PNG's width and height, from its IHDR chunk (bytes 16–23, big-endian). */
function size(base64: string): { width: number; height: number } {
  const png = Buffer.from(base64, "base64");
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

test("real Chrome renders a short and a tall page after a missing one, without crashing", async (ctx) => {
  const { home, tmp, short, tall, missing } = await pagesFolder();
  const found = await systemChrome({ home, tmp }).find();
  if (!found) {
    expect(process.env.CI, "Chrome wasn't found, and CI needs it").toBeFalsy();
    ctx.skip("no Chrome found in the usual places");
  }

  // The missing page first, so the real pages render after it, and last: a
  // failed navigation leaves its load wait unawaited, and that wait rejects
  // when Chrome closes unless the error page's load event came first. Last,
  // Chrome closes straight away (a scratch run without the swallowed
  // rejection crashed 10 runs of 10); first, the pages after it give the
  // event time to come (0 of 10).
  const run = await runChild(home, tmp, [missing, short, tall, missing]);

  expect(run.code, run.stderr).toBe(0);
  const [missingFirst, shortShot, tallShot, missingLast] = JSON.parse(
    run.stdout,
  ) as ({ png: string } | { why: string })[];
  expect(missingFirst).toEqual({ why: "net::ERR_FILE_NOT_FOUND" });
  expect(missingLast).toEqual({ why: "net::ERR_FILE_NOT_FOUND" });
  if (
    !shortShot ||
    !("png" in shortShot) ||
    !tallShot ||
    !("png" in tallShot)
  ) {
    throw new Error(`a real page gave no PNG: ${run.stdout}`);
  }
  const shortSize = size(shortShot.png);
  const tallSize = size(tallShot.png);
  // A phone's 390 CSS px at 2x.
  expect(shortSize.width).toBe(780);
  expect(tallSize.width).toBe(780);
  // 40 CSS px of content at 2x is 80; under 200 leaves no tall blank tail.
  expect(shortSize.height).toBeLessThan(200);
  // The block ends at 1900 CSS px: 3800 at 2x.
  expect(tallSize.height).toBeGreaterThanOrEqual(3800);
});
