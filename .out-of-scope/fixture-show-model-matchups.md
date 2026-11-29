# Leaving the matchups out of `fixture:show --model`

`npm run fixture:show -- <week> --model` prints the header, the team lines and every scored week's matchups. It doesn't get a team-lines-only default or a separate flag for the matchups, and the ticket workflow doesn't tell builds to clip it.

## Why this is out of scope

The output looked costly: a build recorded a jump of about 9.3k tokens around the call. Measured at HEAD on 2026-11-29, the output is much smaller:

| Call | Lines | Characters |
| --- | --- | --- |
| `8 --model` (Sleeper) | 69 | 3,770 |
| `10 --model` (Sleeper) | 83 | 4,409 |
| `14 --model` (Sleeper) | 111 | 5,723 |
| `10 --model --platform espn` | 83 | 4,764 |

That's roughly 1–1.5k tokens a call, so most of the recorded jump came from something else in that turn. Splitting the output would change the lines `test/show-fixture.test.ts` pins and the commands the module map and `ticket-workflow.md` name. The matchups are also the values a test of a week's result needs, so builds would often have to ask for them anyway.

## When to look again

If a build measures the call itself (not the turn around it) costing several thousand tokens, for example on a long ESPN season, start from that measurement.

## Prior requests

- #150: "fixture:show --model prints every week's matchups when a build needs only the team lines"
