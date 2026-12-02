/**
 * Prints a ticket the way `docs/agents/ticket-workflow.md`'s step 1 reads it:
 * with an Agent Brief, the body without its Input sections, then the brief and
 * every comment after it; without one, the body and every comment. Exit 2 on a
 * usage problem; gh's own exit code when it fails; 1 when gh can't run or its
 * reply isn't JSON.
 *
 *   npm run -s ticket -- 179
 */
import { spawnSync } from "node:child_process";
import { type TicketView, ticketText } from "./ticket-text.ts";

const USAGE = "usage: npm run -s ticket -- <n>";

const args = process.argv.slice(2);
const n = args[0]?.replace(/^#/, "");
if (args.length !== 1 || n === undefined || !/^[0-9]+$/.test(n)) {
  console.error(USAGE);
  process.exit(2);
}

const gh = spawnSync(
  "gh",
  ["issue", "view", n, "--json", "title,body,comments"],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
);
if (gh.error !== undefined) {
  console.error(`gh didn't run: ${gh.error.message}`);
  process.exit(1);
}
if (gh.status !== 0) process.exit(gh.status ?? 1);
let view: TicketView;
try {
  view = JSON.parse(gh.stdout) as TicketView;
} catch (e) {
  console.error(`gh's reply wasn't JSON: ${(e as Error).message}`);
  process.exit(1);
}
process.stdout.write(ticketText(view));
