export declare const WORDS: Record<string, number>;
export declare const ORDS: Record<string, number>;
export declare const NUMW: string;
export declare const ORDW: string;
/** What a number can carry after it: "two and a half", "twenty-ish". */
export declare const NUM_SUFFIX = "(?: and a half|-ish)?";
export interface Num {
    n: number;
    /** Decimal places written, for rounding. */
    dp: number;
    /** Said as roughly this ("twenty-ish"), so checked as "about twenty" is. */
    approx?: true;
}
export declare function parseNum(token: string): Num | null;
export declare const NUM_TOKEN: RegExp;
export declare function firstNum(text: string): {
    num: Num;
    index: number;
} | null;
export type Hedge = "over" | "under" | "approx" | null;
export declare const HEDGE: RegExp;
/** A hedge right before a number: "over 950", "nearly two". */
export declare function hedgeBefore(text: string): Hedge;
/** Does a written number agree with a fact, allowing for rounding and hedges? */
export declare function numMatch(claim: Num, hedgeWords: Hedge, fact: number): boolean;
