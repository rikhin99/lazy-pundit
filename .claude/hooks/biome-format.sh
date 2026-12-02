#!/bin/sh
# PreToolUse hook on Bash: the repo formats with Biome (`npm run -s format`).
# In #176's retro `npx prettier --write` downloaded Prettier to format a file,
# which can rewrap it against Biome's rules. Prettier is refused where it runs
# as a command (at a command's start, behind a package runner, a `VAR=x`,
# `env`, `xargs` or `find -exec`), not where its name is an argument (`grep
# prettier`, `npm ls`) or text the shell doesn't run: single quotes, double
# quotes without `$(` or a backtick, and a heredoc with a quoted delimiter. A
# `sh -c '…'` goes through, since its quotes are stripped too.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')

if printf '%s' "$cmd" | perl -0777 -ne '
  s{(<<-?[ \t]*([\x27"])(\w+)\2[^\n]*)\n.*?^[ \t]*\3[ \t]*$}{$1}gms;
  s{\x27[^\x27]*\x27|"(?:[^"\\]|\\.)*"}{
    my $q = $&;
    substr($q, 0, 1) eq "\x27" || $q !~ /\$\(|`/ ? "" : $q
  }ge;
  exit(m~
    (?:^|[;&|(`\n{!]|\$\(|(?<![\w-])(?:then|do|else|-exec)\s)
    \s* (?:\w+=\S*\s+)*
    (?:(?:env|exec|xargs|time|timeout|nice|sudo)\b[^;&|\n`)]*?\s)?
    (?:(?:npx|bunx|bun\s+x|npm\s+(?:exec|x)|pnpm(?:\s+(?:dlx|exec))?
        |yarn(?:\s+(?:dlx|exec))?) \s+ (?:-\S+\s+)*)?
    (?:--\s+)?
    (?:\S*/)? prettier (?:@\S*)? (?=\s|$|[;&|)`])
  ~x ? 0 : 1)'; then
  echo "Format with \`npm run -s format\` (Biome); the repo has no Prettier, and \`npx prettier\` downloads it." >&2
  exit 2
fi
exit 0
