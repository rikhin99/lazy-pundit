/**
 * Renders each page whole at phone width to a PNG beside it, with the same
 * renderer `publish` makes style images with (`systemChrome`: one headless
 * Chrome run, laid out at the width, at 2x, each page's own height), and
 * prints each PNG's path.
 *
 *   npm run -s screenshot -- <page.html>... [--width 390] [--label <name>]
 *
 * The PNG is `week-10.tabloid.390.png`, so it never overwrites the style
 * image publish wrote. `--label` puts its name in each PNG's
 * (`week-10.tabloid.no-llm.390.png`), so a second run on the same pages,
 * after an edit, keeps the first's.
 *
 * Needs Google Chrome or Chromium; set CHROME to its binary if it isn't in
 * the usual place.
 */
import { existsSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { resolve } from "node:path";
import { systemChrome } from "../src/chrome.ts";

function stop(message: string): never {
  console.error(message);
  process.exit(2);
}

const USAGE =
  "usage: npm run -s screenshot -- <page.html>... [--width 390] [--label <name>]";
const args = process.argv.slice(2);
const widthAt = args.indexOf("--width");
let width = 390;
if (widthAt >= 0) {
  width = Number(args[widthAt + 1]);
  if (!Number.isInteger(width) || width <= 0) stop("--width takes a number");
  args.splice(widthAt, 2);
}
const labelAt = args.indexOf("--label");
const label = labelAt < 0 ? undefined : args[labelAt + 1];
if (labelAt >= 0) {
  if (!label || !/^[\w-]+$/.test(label)) {
    stop("--label takes a name of letters, digits, - and _");
  }
  args.splice(labelAt, 2);
}
if (args.length === 0) stop(USAGE);

const pages = args.map((arg) => {
  const page = resolve(arg);
  if (!existsSync(page)) stop(`No such page: ${arg}`);
  return page;
});
const chrome = systemChrome({
  home: homedir(),
  tmp: tmpdir(),
  width,
  ...(process.env.CHROME ? { binary: process.env.CHROME } : {}),
});
if (!(await chrome.find())) stop("No Chrome found; set CHROME to its binary.");
const captures = await chrome.capture(pages);
for (const [i, page] of pages.entries()) {
  const capture = captures[i];
  if (!capture || !("png" in capture)) {
    stop(`Chrome failed on ${args[i]}: ${capture?.why ?? "no image"}`);
  }
  const png = `${page.replace(/\.html$/, "")}${label ? `.${label}` : ""}.${width}.png`;
  writeFileSync(png, capture.png);
  console.log(png);
}
