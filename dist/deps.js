import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ANTHROPIC_API, anthropicLlm } from "./anthropic.js";
import { systemChrome } from "./chrome.js";
import { noClipboard, systemClipboard } from "./clipboard.js";
import { systemClock } from "./clock.js";
import { ESPN_API } from "./espn/api.js";
import { fileTransport } from "./file-transport.js";
import { httpTransport } from "./transport.js";
/**
 * The installed release's version, read from package.json at runtime so it
 * can't drift: the package root is one level above `src/` and `dist/` alike.
 */
export function packageVersion() {
    const url = new URL("../package.json", import.meta.url);
    return JSON.parse(readFileSync(url, "utf8")).version;
}
/** A clock stopped at `iso`, for a scripted run of a replay. */
function fixedAt(iso) {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) {
        throw new Error(`LAZY_PUNDIT_NOW is ${iso}, not an ISO time.`);
    }
    return { now: () => new Date(at) };
}
/**
 * A replay whose ESPN league is private to `cookie`: an ESPN request without
 * it gets a 401, as ESPN answers a private league. No cookie, no change.
 */
function privateTo(cookie, replay) {
    if (!cookie)
        return replay;
    return {
        request: (req) => req.url.startsWith(ESPN_API) &&
            req.headers?.Cookie !== `espn_s2=${cookie}`
            ? Promise.resolve({ status: 401, body: new Uint8Array() })
            : replay.request(req),
    };
}
/**
 * A replay that sends nothing to Anthropic: a request to its API, which no
 * snapshot records, fails saying so, so the key check's warning doesn't
 * report the replay's 404 as Anthropic's answer.
 */
function withoutAnthropic(replay) {
    return {
        request: (req) => req.url.startsWith(ANTHROPIC_API)
            ? Promise.reject(new Error("LAZY_PUNDIT_REPLAY is set, so nothing went to Anthropic"))
            : replay.request(req),
    };
}
/**
 * The real network, system time and system clipboard, with folders and
 * overrides read from the environment. This is the only place that reads
 * environment variables:
 *
 *   XDG_CONFIG_HOME        config folder, else ~/.config (then /lazy-pundit)
 *   XDG_CACHE_HOME         cache folder, else ~/.cache (then /lazy-pundit)
 *   ANTHROPIC_API_KEY      overrides the stored Anthropic key
 *   LAZY_PUNDIT_ESPN_S2    overrides the stored espn_s2 cookie
 *   NO_COLOR               not empty: the terminal output has no bold
 *   LAZY_PUNDIT_CLIPBOARD  `off` leaves the clipboard alone, as on a machine
 *                          without one, so scripted runs don't overwrite it
 *   LAZY_PUNDIT_REPLAY     a snapshot's folder: every request replays it, not
 *                          the network, so scripted runs stay offline; one it
 *                          didn't record gets a 404, and the key check and
 *                          every LLM call fail with a reason that says
 *                          nothing went to Anthropic
 *   LAZY_PUNDIT_NOW        with LAZY_PUNDIT_REPLAY, an ISO time the clock
 *                          reads instead of the system's, so a scripted run
 *                          asks for the replay's season
 *   LAZY_PUNDIT_REPLAY_COOKIE  with LAZY_PUNDIT_REPLAY, the one espn_s2 the
 *                          replayed ESPN league reads with: any other, or
 *                          none, gets a 401, as from a private league
 *   CLAUDE_CONFIG_DIR      Claude Code's folder, else ~/.claude, where doctor
 *                          reads which lazy-pundit plugin is installed
 *   CHROME                 Chrome's binary, else the usual places, for the
 *                          style images publish writes
 */
export function systemDeps() {
    const env = process.env;
    const home = homedir();
    const transport = env.LAZY_PUNDIT_REPLAY
        ? withoutAnthropic(privateTo(env.LAZY_PUNDIT_REPLAY_COOKIE, fileTransport(dirname(env.LAZY_PUNDIT_REPLAY), basename(env.LAZY_PUNDIT_REPLAY))))
        : httpTransport();
    return {
        transport,
        llm: anthropicLlm(transport),
        clock: env.LAZY_PUNDIT_REPLAY && env.LAZY_PUNDIT_NOW
            ? fixedAt(env.LAZY_PUNDIT_NOW)
            : systemClock,
        clipboard: env.LAZY_PUNDIT_CLIPBOARD === "off" ? noClipboard : systemClipboard,
        chrome: systemChrome({
            home,
            tmp: tmpdir(),
            ...(env.CHROME ? { binary: env.CHROME } : {}),
        }),
        cacheDir: join(env.XDG_CACHE_HOME || join(home, ".cache"), "lazy-pundit"),
        configDir: join(env.XDG_CONFIG_HOME || join(home, ".config"), "lazy-pundit"),
        workspacesDir: join(home, "lazy-pundit"),
        homeDir: home,
        cwd: process.cwd(),
        env: {
            ...(env.ANTHROPIC_API_KEY
                ? { anthropicApiKey: env.ANTHROPIC_API_KEY }
                : {}),
            ...(env.LAZY_PUNDIT_ESPN_S2 ? { espnS2: env.LAZY_PUNDIT_ESPN_S2 } : {}),
            nodeVersion: process.version,
            ...(env.NO_COLOR ? { noColor: true } : {}),
            ...(env.CLAUDE_CONFIG_DIR
                ? { claudeConfigDir: env.CLAUDE_CONFIG_DIR }
                : {}),
        },
    };
}
//# sourceMappingURL=deps.js.map