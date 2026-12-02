import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

const root = join(import.meta.dirname, "..");

async function json(path: string) {
  return JSON.parse(await readFile(join(root, path), "utf8"));
}

test("the lazy-pundit plugin's version is the package's", async () => {
  const pkg = await json("package.json");
  const plugin = await json("plugins/lazy-pundit/.claude-plugin/plugin.json");

  expect(plugin.version).toBe(pkg.version);
});

test("the marketplace lists the one plugin, from its own folder, with no version of its own", async () => {
  const marketplace = await json(".claude-plugin/marketplace.json");

  expect(marketplace.plugins).toEqual([
    expect.objectContaining({
      name: "lazy-pundit",
      source: "./plugins/lazy-pundit",
    }),
  ]);
  expect(marketplace.plugins[0]).not.toHaveProperty("version");
});
