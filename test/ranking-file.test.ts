import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { draft } from "../src/index.ts";
import {
  frozenCopy,
  type PublishRecord,
  parseRanking,
  publishRecordOf,
} from "../src/ranking-file.ts";
import { fearTheTurtle } from "./support/workspace.ts";

const NAME = "week-08.published.md";

/** Fear The Turtle's week-8 draft, as text. */
async function week8Draft(): Promise<string> {
  const { dir, deps } = await fearTheTurtle(8);
  const { path } = await draft(dir, deps);
  return readFile(path, "utf8");
}

/** The publish record a frozen copy of `text` with `record` reads back. */
function readBack(text: string, record: PublishRecord): PublishRecord {
  const frozen = parseRanking(NAME, frozenCopy(NAME, text, record)).meta;
  return publishRecordOf(frozen, parseRanking(NAME, text).meta);
}

describe("publishRecordOf", () => {
  test("reads back every field a frozen copy was written with", async () => {
    const text = await week8Draft();
    const record: PublishRecord = {
      edition: 3,
      firstPublishedAt: "2025-10-28T14:00:00.000Z",
      blurbProblems: { hard: 1, soft: 2 },
      logEntries: [
        { week: 7, rule: "Taco", text: "Paid up." },
        { week: 8, text: "Trade veto." },
      ],
      houseRuleOutcomes: { Taco: "The Hustle" },
    };

    expect(readBack(text, record)).toEqual(record);
  });

  test("reads back a record with no changed house rule outcomes without them", async () => {
    const text = await week8Draft();
    const record: PublishRecord = {
      edition: 2,
      firstPublishedAt: "2025-10-28T14:00:00.000Z",
      blurbProblems: { hard: 0, soft: 1 },
      logEntries: [],
    };

    expect(readBack(text, record)).toEqual(record);
  });

  test("leaves out house rule outcomes the draft already recorded", async () => {
    const text = frozenCopy(NAME, await week8Draft(), {
      edition: 1,
      firstPublishedAt: "2025-10-28T14:00:00.000Z",
      blurbProblems: { hard: 0, soft: 0 },
      logEntries: [],
      houseRuleOutcomes: { Taco: "The Hustle" },
    });
    const meta = parseRanking(NAME, text).meta;

    expect(publishRecordOf(meta, meta)).toEqual({
      edition: 1,
      firstPublishedAt: "2025-10-28T14:00:00.000Z",
      blurbProblems: { hard: 0, soft: 0 },
      logEntries: [],
    });
  });

  test("an older frozen copy with no publish record lines reads back the defaults", async () => {
    const meta = parseRanking(NAME, await week8Draft()).meta;

    expect(publishRecordOf(meta, meta)).toEqual({
      edition: 1,
      firstPublishedAt: "",
      blurbProblems: { hard: 0, soft: 0 },
      logEntries: [],
    });
  });
});
