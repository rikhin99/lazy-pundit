import { agrees, kindOf, resolve, statOf } from "./evidence.js";
import { edgeGroup, groupsOf, labelNumber, } from "./extract.js";
import { normalize } from "./names.js";
import { numMatch } from "./numbers.js";
import { teamPrefix } from "./players.js";
export function teamName(ctx, team) {
    return ctx.input.nicknames[team]?.[0] ?? team;
}
export function show(ctx, r) {
    const who = teamPrefix(ctx, r);
    const value = r.kind === "team" || r.kind === "teams"
        ? String(r.value)
            .split(",")
            .map((t) => teamName(ctx, t))
            .join(", ")
        : r.value;
    return `${who}${r.stat} is ${value}`;
}
export const LOOSE_PLAYOFF_PHRASE = "a loose playoff phrase; only clinched, a bye or eliminated is checked";
/** Why "nearly lost nine straight" is unchecked: it says what didn't quite happen. */
const HEDGED_STREAK = "a hedged streak; only a streak said outright is checked";
/** Judges an untagged claim against its claim's team's stats only. */
export function judge(ctx, team, text, f) {
    const week = f.week;
    const shape = f.shape;
    const none = (status, reason) => ({
        status,
        reason,
        hits: [],
    });
    if (shape.type === "result") {
        const want = shape.won ? "W" : "L";
        const me = team === shape.opponent ? null : team;
        if (!me)
            return none("unchecked", "no team to check this result against");
        const opp = resolve(ctx, `w${week}.opponent`, me);
        const res = resolve(ctx, `w${week}.result`, me);
        if (!opp || !res)
            return none("unchecked", `no week ${week} result in the evidence pack`);
        if (opp.value === shape.opponent && res.value === want) {
            return {
                status: "verified",
                reason: `w${week}.result is ${want} against ${teamName(ctx, shape.opponent)}`,
                hits: [{ team: me, stat: `w${week}.result` }],
            };
        }
        if (opp.value !== shape.opponent) {
            return none("wrong", `w${week}.opponent is ${teamName(ctx, String(opp.value))}`);
        }
        return none("wrong", `w${week}.result is ${res.value}`);
    }
    if (shape.type === "score")
        return judgeScore(ctx, team, shape, f.end - f.start, week);
    if (shape.type === "place") {
        const r = team ? resolve(ctx, shape.key, team) : null;
        if (!r || typeof r.value !== "number")
            return none("unchecked", noStats(ctx, week, [shape.key]));
        if (!shape.test(r.value))
            return none("wrong", show(ctx, r));
        const hits = [{ team, stat: shape.key }];
        return { status: "verified", reason: verifiedReason(ctx, hits), hits };
    }
    if (shape.type === "move") {
        const r = team ? resolve(ctx, "move", team) : null;
        if (!team || !r)
            return none("unchecked", "no movement to check against");
        const ok = r.value === shape.by;
        if (ok)
            return {
                status: "verified",
                reason: verifiedReason(ctx, [{ team, stat: "move" }]),
                hits: [{ team, stat: "move" }],
            };
        if (r.value === "new")
            return none("wrong", "move is new: the team has no earlier place");
        return none("wrong", show(ctx, r));
    }
    if (shape.type === "group") {
        if (!groupsOf(ctx).length)
            return none("unchecked", "the ranking has no groups");
        if (!team)
            return none("unchecked", "no team to check this group against");
        const r = resolve(ctx, "group", team);
        const label = r ? String(r.value) : null;
        const ok = label !== null &&
            (shape.label !== undefined
                ? normalize(label) === normalize(shape.label)
                : shape.edge !== undefined
                    ? label === edgeGroup(ctx, shape.edge)
                    : labelNumber(label) === shape.tier);
        if (ok)
            return {
                status: "verified",
                reason: `group is ${label}`,
                hits: [{ team, stat: "group" }],
            };
        return none("wrong", label ? `group is ${label}` : "the team isn't in a group");
    }
    if (shape.type === "playoffs") {
        if (shape.want === null) {
            return none("unchecked", LOOSE_PLAYOFF_PHRASE);
        }
        const r = team ? resolve(ctx, "playoffs", team) : null;
        const v = r?.value;
        const ok = v === shape.want || (shape.want === "clinched" && v === "clinched_bye");
        // A team knocked out of the bracket was eliminated, though it clinched.
        const stat = ok
            ? "playoffs"
            : shape.want === "eliminated" && team && resolve(ctx, "knocked_out", team)
                ? "knocked_out"
                : null;
        if (stat) {
            return {
                status: "verified",
                reason: verifiedReason(ctx, [{ team, stat }]),
                hits: [{ team, stat }],
            };
        }
        return none("wrong", r
            ? show(ctx, r)
            : "no settled playoff status: it still depends on matchups to come");
    }
    // a stat
    const matches = (r) => {
        if (shape.record)
            return r.kind === "record" && agrees(ctx, r, shape.record);
        if (shape.num &&
            (r.kind === "number" || r.kind === "luck" || r.kind === "ordinal")) {
            if (typeof r.value !== "number")
                return false;
            if (r.kind === "ordinal" && (shape.num.dp || shape.hedge))
                return false;
            const fact = r.kind === "luck" ? Math.abs(r.value) : r.value;
            return numMatch(shape.num, shape.hedge ?? null, fact);
        }
        if (r.kind === "streak")
            return agrees(ctx, r, text);
        return false;
    };
    const hitsFor = (keys) => {
        const hits = [];
        if (!team)
            return hits;
        for (const k of keys) {
            const r = resolve(ctx, k, team);
            if (r && matches(r))
                hits.push({ team, stat: k });
        }
        return hits;
    };
    if (shape.nearMiss) {
        return none("unchecked", HEDGED_STREAK);
    }
    if (shape.keys.length) {
        const hits = hitsFor(shape.keys);
        if (hits.length)
            return { status: "verified", reason: verifiedReason(ctx, hits), hits };
        if (shape.score) {
            const v = judgeScore(ctx, team, shape.score, f.end - f.start, week);
            if (v.status === "verified")
                return v;
        }
        const facts = team
            ? shape.keys
                .map((k) => resolve(ctx, k, team))
                .filter((r) => !!r)
            : [];
        if (!facts.length)
            return none("unchecked", noStats(ctx, week, shape.keys));
        return none("wrong", facts.map((r) => show(ctx, r)).join(", "));
    }
    // nothing says which stat: try every stat of the right shape
    const pool = new Set();
    if (team) {
        for (const [k, v] of Object.entries(ctx.evidence.teams[team] ?? {})) {
            const kind = kindOf(k, v);
            if (shape.ordinal
                ? kind === "ordinal"
                : kind === "number" || (kind === "ordinal" && !shape.num?.dp)) {
                pool.add(k);
            }
        }
        if (shape.ordinal && ctx.order[team])
            pool.add("place");
    }
    const hits = hitsFor([...pool]);
    if (!shape.ordinal) {
        for (const [k, v] of Object.entries(ctx.evidence.league)) {
            if (typeof v === "number" &&
                shape.num &&
                numMatch(shape.num, shape.hedge ?? null, v)) {
                hits.push({ team: null, stat: k });
            }
        }
    }
    if (hits.length) {
        return {
            status: "loose",
            reason: `matches ${verifiedReason(ctx, hits)}, but the sentence doesn't say which stat`,
            hits: [],
        };
    }
    return none("unchecked", "no stat in the evidence pack matches");
}
export function judgeScore(ctx, 
/** The claim's team; its matchup's score is read from either side. */
team, shape, length, 
/** The week the claim reads (`Found.week`). */
week) {
    const P = `w${week}.points`;
    const O = `w${week}.opp_points`;
    const first = { start: 0, end: shape.split };
    const second = { start: shape.split + 1, end: length };
    const pts = team ? resolve(ctx, P, team)?.value : undefined;
    const opp = team ? resolve(ctx, O, team)?.value : undefined;
    if (typeof pts === "number" && typeof opp === "number") {
        if (numMatch(shape.a, null, pts) && numMatch(shape.b, null, opp)) {
            return {
                status: "verified",
                reason: `week ${week} score was ${pts}-${opp}`,
                hits: [
                    { team, stat: P, part: first },
                    { team, stat: O, part: second },
                ],
            };
        }
        if (numMatch(shape.a, null, opp) && numMatch(shape.b, null, pts)) {
            return {
                status: "verified",
                reason: `week ${week} score was ${opp}-${pts}, from the opponent's side`,
                hits: [
                    { team, stat: O, part: first },
                    { team, stat: P, part: second },
                ],
            };
        }
    }
    if (pts === undefined || opp === undefined) {
        return {
            status: "unchecked",
            reason: week === ctx.evidence.week
                ? `no week ${week} score to check against`
                : `no week ${week} score in the evidence pack`,
            hits: [],
        };
    }
    return {
        status: "wrong",
        reason: `week ${week} score was ${pts}-${opp}`,
        hits: [],
    };
}
/**
 * Why a claim is unchecked when the evidence pack has none of `keys`. A week
 * the claim names, other than the ranking week, is said as a week the pack
 * doesn't hold: "no week 5 points in the evidence pack".
 */
function noStats(ctx, week, keys) {
    return week !== ctx.evidence.week &&
        keys.every((k) => k.startsWith(`w${week}.`))
        ? `no week ${week} ${keys.map(statOf).join(" or ")} in the evidence pack`
        : `no ${keys.join(" or ")} to check against`;
}
export function idFor(ctx, hit) {
    return hit.team && hit.team !== ctx.input.team
        ? `${hit.team}/${hit.stat}`
        : hit.stat;
}
export function verifiedReason(ctx, hits) {
    return hits
        .map((h) => {
        const r = resolve(ctx, h.stat, h.team);
        return r ? show(ctx, r) : idFor(ctx, h);
    })
        .join(", ");
}
//# sourceMappingURL=judge.js.map