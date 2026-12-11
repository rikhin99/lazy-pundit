import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { type ZodType, z } from "zod";
import {
  CONFIG_FORMAT,
  configSchema,
  credentialsSchema,
  spendSchema,
} from "../src/config.ts";
import { FORMAT } from "../src/index.ts";
import { leagueFileSchema } from "../src/league-file.ts";
import { llmProseFileSchema } from "../src/llm-prose-file.ts";
import { loreSchema } from "../src/lore.ts";
import { newestScoredWeekSchema } from "../src/newest-scored-week.ts";
import { personaSchema } from "../src/persona.ts";
import { punditSettingsSchema } from "../src/pundit-settings.ts";
import { metaSchema } from "../src/ranking-file.ts";
import { manifestSchema, SNAPSHOT_FORMAT } from "../src/snapshot.ts";
import { weekNoteSchema } from "../src/week-note.ts";
import { workspaceSchema } from "../src/workspace.ts";

/**
 * The shape of every file each format version describes, as a hash of the
 * schemas' JSON Schema. A schema change fails here until its version is bumped
 * and the new version's hash is added. Released entries are never edited:
 * a file written by that version must still be recognised by its number.
 * A version is released once a git tag contains it (FORMAT 1 since v0.1.0).
 * Until then, replace its hash rather than bumping. After that, a change that
 * only widens what a file accepts, so every released file stays valid (as
 * `platform: espn` did in #63 part b), may replace the hash with a dated note
 * beside it; any other change bumps the version.
 * A heading that a pundit-written body now reserves (`week` in #165,
 * `Off limits` in #187) is no schema change and gets no bump; the CHANGELOG
 * tells pundits what an existing such heading now does.
 * Keep these schemas convertible to JSON Schema: no `.transform()`. Parse a
 * value in a helper and check it with `.refine()`, as persona.ts's length does.
 */
const RECORDED = {
  FORMAT: {
    // Replaced after v0.1.0 (#63 part b): workspace.md's `platform` also takes
    // `espn`, so every v0.1.0 file is still valid under it. Replaced again
    // 2026-11-30 (#162): the LLM prose file takes an optional `assistant`
    // list, so every earlier file is still valid under it. Replaced again
    // 2026-12-02 (#165): a week note is a new file, so no earlier file changes.
    // Replaced again 2026-12-11 (#201): `.snapshots/scored-week.md` is a new
    // file, so no earlier file changes.
    1: "fa3f96932c95448a9c4ca5a5f382862818453c2003ae29aedf77bed218564538",
  } as Record<number, string>,
  SNAPSHOT_FORMAT: {
    1: "12433ddcbaaed4fcea883fea30927bac312c0ec35c823167a93c480e8e79fd42",
  } as Record<number, string>,
  CONFIG_FORMAT: {
    1: "e6305a6713f98408246fac7c27de221ca0981472028e8b62ae492129951b3650",
  } as Record<number, string>,
};

function shapeHash(...schemas: ZodType[]): string {
  const json = JSON.stringify(schemas.map((s) => z.toJSONSchema(s)));
  return createHash("sha256").update(json).digest("hex");
}

test.each([
  [
    "FORMAT",
    FORMAT,
    shapeHash(
      metaSchema,
      workspaceSchema,
      personaSchema,
      loreSchema,
      punditSettingsSchema,
      leagueFileSchema,
      llmProseFileSchema,
      weekNoteSchema,
      newestScoredWeekSchema,
    ),
  ],
  ["SNAPSHOT_FORMAT", SNAPSHOT_FORMAT, shapeHash(manifestSchema)],
  [
    "CONFIG_FORMAT",
    CONFIG_FORMAT,
    shapeHash(configSchema, credentialsSchema, spendSchema),
  ],
] as const)(
  "%s %i matches the file shape recorded for it",
  (name, version, hash) => {
    expect(
      RECORDED[name][version],
      `the files ${name} ${version} describes changed shape: bump ${name} and record its hash, ${hash}`,
    ).toBe(hash);
  },
);
