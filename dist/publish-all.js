import { eachLeague, isolated, } from "./all-leagues.js";
import { preparePublish, relaxedPersona, writePublished, } from "./publish.js";
import { status } from "./status.js";
/** What a held league is told on the summary. */
const HELD = "held: fix it or publish it alone";
/**
 * `publish --all`: checks the latest draft of every league workspace
 * `config.yaml` lists, selects each one that's not published, changed since
 * publishing or published with outputs missing (whose publish writes only
 * those), holds back any whose publish would ask first, asks once
 * about the selected ones, then publishes them, each in isolation and
 * without the clipboard.
 */
export async function publishAll(deps, opts = {}) {
    // Each selected league with its prepared publish, in listed order.
    const selected = [];
    const leagues = [];
    await eachLeague(deps, async (league) => {
        const planned = await plan(league, deps);
        if (planned.league.outcome === "selected" && planned.prepared) {
            selected.push({ league, prepared: planned.prepared });
        }
        return planned.league;
    }, (o) => {
        const league = o.outcome === "done"
            ? o.result
            : { slug: o.slug, dir: o.dir, outcome: "failed", reason: o.reason };
        leagues.push(league);
        opts.onPlanned?.(league);
    });
    const slugs = selected.map((s) => s.league.slug);
    opts.onSelected?.(slugs);
    const answer = await answerFor(slugs, opts);
    if (answer !== "yes")
        return { leagues, answer, published: [] };
    const published = [];
    let chromeNote;
    for (const { league, prepared } of selected) {
        const outcome = await isolated(league, async () => {
            const result = await writePublished(prepared, deps, {
                showPath: opts.showPath ?? ((path) => path),
                copy: false,
            });
            chromeNote ??= result.chromeNote;
            const { week, publishedPath, textPath, stylePaths, written, problems } = result;
            return {
                week,
                publishedPath,
                textPath,
                stylePaths,
                written,
                ...(result.keptEdition !== undefined && {
                    keptEdition: result.keptEdition,
                }),
                problems,
                images: result.images,
                imageNotes: result.imageNotes,
            };
        });
        published.push(outcome);
        opts.onPublished?.(outcome);
    }
    return { leagues, answer, published, ...(chromeNote && { chromeNote }) };
}
/** How the one question about the selected leagues goes, or why it isn't asked. */
async function answerFor(slugs, { yes, confirm }) {
    if (slugs.length === 0)
        return "nothing to publish";
    if (yes)
        return "yes";
    if (!confirm)
        return "no one to ask";
    return (await confirm(slugs)) ? "yes" : "no";
}
/**
 * One league's place before the question, and its prepared publish when it's
 * held or selected. A published, unchanged draft is skipped before any fetch.
 */
async function plan({ slug, dir }, deps) {
    const { draft } = await status(dir, deps);
    const skipped = (reason) => ({
        league: {
            slug,
            dir,
            outcome: "skipped",
            reason,
            line: `${slug}: skipped, ${reason}`,
        },
    });
    if (!draft)
        return skipped("no draft");
    if (draft.publishState === "published") {
        return skipped("already published and unchanged");
    }
    const prepared = await preparePublish(dir, deps);
    const { week, problems, hard, warnings, preseasonNote } = prepared;
    const held = hard.length > 0 || (await relaxedPersona(prepared)) !== undefined;
    const soft = problems.length - hard.length;
    const line = [
        slug,
        `week ${week}`,
        `${hard.length} hard, ${soft} soft`,
        draft.publishState,
    ].join(" · ");
    const notes = [
        ...warnings,
        ...(preseasonNote ? [preseasonNote] : []),
        ...(held ? [HELD] : []),
    ];
    return {
        league: {
            slug,
            dir,
            outcome: held ? "held" : "selected",
            week,
            publishState: draft.publishState,
            line,
            notes,
        },
        prepared,
    };
}
//# sourceMappingURL=publish-all.js.map