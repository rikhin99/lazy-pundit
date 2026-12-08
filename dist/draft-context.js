/**
 * The draft context for the ranking week in `data`: a new draft's, or the
 * one a draft was written from, for a revision.
 */
export function draftContext(league, data, persona, lore, stakes, lastBlurbs, recentLore) {
    return {
        league: league.name,
        season: league.season,
        week: data.week,
        ...(data.inProgressWeek !== undefined && {
            inProgressWeek: data.inProgressWeek,
        }),
        teams: league.teams.map((t) => ({
            id: t.id,
            name: t.name,
            managers: t.managers.map((m) => m.displayName),
        })),
        evidence: data.evidence,
        persona,
        lore,
        stakes,
        ...(lastBlurbs ? { lastBlurbs } : {}),
        recentLore,
    };
}
//# sourceMappingURL=draft-context.js.map