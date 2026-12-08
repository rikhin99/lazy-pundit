/** One page's render: its PNG, or why there's none. */
export type Capture = {
    png: Uint8Array;
} | {
    why: string;
};
/**
 * Chrome, which renders style pages to style images. Library code runs it
 * only through one of these.
 */
export interface Chrome {
    /** Chrome's binary, or undefined when none is found. */
    find(): Promise<string | undefined>;
    /**
     * Renders each page (a file's path) whole at phone width to a PNG, in one
     * Chrome run, each in order. With no Chrome found, each says so.
     */
    capture(pages: string[]): Promise<Capture[]>;
    /** The binary `CHROME` names, when it's set: the only place `find` looks. */
    named?: string;
}
/**
 * Why `find` found no Chrome, and the fix, for `publish`'s note and
 * `doctor`'s check alike: `CHROME` naming nothing to run is its own case,
 * since installing Chrome wouldn't help.
 */
export declare function noChromeFound(chrome: Chrome): {
    why: string;
    fix: string;
};
/**
 * The production Chrome: the binary `binary` names (`$CHROME`) when given,
 * else the first in the usual places under `home`. It renders over Chrome's
 * DevTools pipe, so one headless run measures and shoots every page, with a
 * throwaway profile in `tmp`. `width` is the layout width, a phone's unless
 * given (the screenshot script's `--width`).
 */
export declare function systemChrome({ home, tmp, binary, width, }: {
    home: string;
    tmp: string;
    binary?: string;
    width?: number;
}): Chrome;
/** No Chrome: as on a machine without one. */
export declare const noChrome: Chrome;
