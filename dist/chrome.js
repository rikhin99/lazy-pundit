import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
/**
 * Why `find` found no Chrome, and the fix, for `publish`'s note and
 * `doctor`'s check alike: `CHROME` naming nothing to run is its own case,
 * since installing Chrome wouldn't help.
 */
export function noChromeFound(chrome) {
    return chrome.named
        ? {
            why: `CHROME names ${chrome.named}, where there's no program to run`,
            fix: "Set CHROME to Chrome's binary, or unset it to look in the usual places",
        }
        : {
            why: "No Chrome found",
            fix: "Install Google Chrome or Chromium, or set CHROME to its binary",
        };
}
/** The width a style image lays its page out at: a phone's. */
const IMAGE_WIDTH = 390;
/** Device pixels per CSS pixel: a 390px layout is a 780px-wide PNG. */
const IMAGE_SCALE = 2;
/** How long one Chrome run may take, all its pages together. */
const CHROME_WAIT_MS = 60_000;
/** Where Chrome or Chromium is usually installed on macOS and Linux. */
function usualPlaces(home) {
    const app = (name, binary) => `Applications/${name}.app/Contents/MacOS/${binary}`;
    return [
        `/${app("Google Chrome", "Google Chrome")}`,
        join(home, app("Google Chrome", "Google Chrome")),
        `/${app("Chromium", "Chromium")}`,
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/snap/bin/chromium",
    ];
}
async function executable(path) {
    try {
        await access(path, constants.X_OK);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * The production Chrome: the binary `binary` names (`$CHROME`) when given,
 * else the first in the usual places under `home`. It renders over Chrome's
 * DevTools pipe, so one headless run measures and shoots every page, with a
 * throwaway profile in `tmp`. `width` is the layout width, a phone's unless
 * given (the screenshot script's `--width`).
 */
export function systemChrome({ home, tmp, binary, width = IMAGE_WIDTH, }) {
    const find = async () => {
        for (const path of binary ? [binary] : usualPlaces(home)) {
            if (await executable(path))
                return path;
        }
        return undefined;
    };
    return {
        ...(binary && { named: binary }),
        find,
        async capture(pages) {
            const path = await find();
            if (!path)
                return pages.map(() => ({ why: "no Chrome found" }));
            return captureWith(path, tmp, width, pages);
        },
    };
}
/** No Chrome: as on a machine without one. */
export const noChrome = {
    find: async () => undefined,
    capture: async (pages) => pages.map(() => ({ why: "no Chrome found" })),
};
async function captureWith(binary, tmp, width, pages) {
    const profile = await mkdtemp(join(tmp, "lazy-pundit-chrome-"));
    const child = spawn(binary, [
        "--headless=new",
        "--remote-debugging-pipe",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--hide-scrollbars",
        // Under a temp HOME, macOS has no keychain for Chrome: without these it
        // opens a "Keychain Not Found" dialog and exits non-zero.
        "--use-mock-keychain",
        "--password-store=basic",
        "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (d) => {
        stderr = (stderr + d).slice(-2000);
    });
    const pending = new Map();
    const listeners = new Set();
    let ended;
    // Settles when the run ends, so a wait for an event Chrome never sends
    // ends with it.
    let stop = () => { };
    const stopped = new Promise((_, reject) => {
        stop = reject;
    });
    stopped.catch(() => { });
    const end = (why) => {
        ended ??= why;
        stop(ended);
        for (const p of pending.values())
            p.reject(ended);
        pending.clear();
    };
    child.on("error", (err) => end(err));
    // `close`, not `exit`: by then its stderr has all been read.
    child.on("close", (code) => end(new Error(`Chrome exited (code ${code})${stderr.trim() ? `: ${lastLine(stderr)}` : ""}`)));
    const input = child.stdio[3];
    const output = child.stdio[4];
    // Chrome going away resets its pipe (on Linux, before `close`): the
    // `close` that follows ends the run with its exit code and stderr, which
    // say more than "read ECONNRESET". A run that never closes hits the timer.
    for (const pipe of [input, output])
        pipe.on("error", () => { });
    let buffer = "";
    output.on("data", (data) => {
        buffer += data.toString("utf8");
        for (let at = buffer.indexOf("\0"); at >= 0; at = buffer.indexOf("\0")) {
            const message = JSON.parse(buffer.slice(0, at));
            buffer = buffer.slice(at + 1);
            const waiting = message.id && pending.get(message.id);
            if (waiting) {
                pending.delete(message.id);
                if (message.error)
                    waiting.reject(new Error(message.error.message));
                else
                    waiting.resolve(message);
            }
            else {
                for (const listen of listeners)
                    listen(message);
            }
        }
    });
    let lastId = 0;
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        if (ended)
            return reject(ended);
        const id = ++lastId;
        pending.set(id, { resolve: (m) => resolve(m.result ?? {}), reject });
        input.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`);
    });
    const event = (method, sessionId) => Promise.race([
        stopped,
        new Promise((resolve) => {
            const listen = (m) => {
                if (m.method !== method || m.sessionId !== sessionId)
                    return;
                listeners.delete(listen);
                resolve();
            };
            listeners.add(listen);
        }),
    ]);
    const shoot = async (page) => {
        const { targetId } = await send("Target.createTarget", {
            url: "about:blank",
        });
        const { sessionId } = (await send("Target.attachToTarget", {
            targetId,
            flatten: true,
        }));
        const metrics = (height) => send("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: IMAGE_SCALE,
            mobile: false,
        }, sessionId);
        await send("Page.enable", {}, sessionId);
        // A 1px viewport, so the page's scroll height is its own and never the
        // viewport's: a short page gets no blank tail.
        await metrics(1);
        const loaded = event("Page.loadEventFired", sessionId);
        // A navigation that fails is thrown below, leaving this unawaited: its
        // rejection when Chrome closes mustn't go unhandled.
        loaded.catch(() => { });
        const navigated = await send("Page.navigate", { url: pathToFileURL(page).href }, sessionId);
        if (typeof navigated.errorText === "string") {
            throw new Error(navigated.errorText);
        }
        await loaded;
        // The page's whole height, content laid out outside the flow included,
        // so a tall page gets no crop.
        const { result } = (await send("Runtime.evaluate", {
            expression: "Math.max(document.documentElement.scrollHeight, Math.ceil(document.documentElement.getBoundingClientRect().height))",
            returnByValue: true,
        }, sessionId));
        await metrics(Math.max(1, result.value));
        const { data } = (await send("Page.captureScreenshot", { format: "png" }, sessionId));
        await send("Target.closeTarget", { targetId });
        return Buffer.from(data, "base64");
    };
    const timer = setTimeout(() => {
        end(new Error(`Chrome didn't finish within ${CHROME_WAIT_MS / 1000}s`));
        child.kill();
    }, CHROME_WAIT_MS);
    try {
        const outcomes = [];
        for (const page of pages) {
            try {
                outcomes.push({ png: await shoot(page) });
            }
            catch (err) {
                outcomes.push({ why: err.message });
            }
        }
        await send("Browser.close").catch(() => { });
        return outcomes;
    }
    finally {
        clearTimeout(timer);
        child.kill();
        await rm(profile, { recursive: true, force: true }).catch(() => { });
    }
}
function lastLine(text) {
    return text.trim().split("\n").at(-1) ?? "";
}
//# sourceMappingURL=chrome.js.map