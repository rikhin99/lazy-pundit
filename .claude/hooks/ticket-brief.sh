#!/bin/sh
# PreToolUse hook on Bash: a ticket comes into the main session as
# docs/agents/ticket-workflow.md step 1 reads it, through `npm run -s ticket`.
# A hand-written `gh issue view` prints the body's Input sections, which the
# Agent Brief supersedes, or the whole thread (#123's retro: 7.2k; #171's).
# Reading other tickets fills the session with their text, so neighbouring
# tickets go to an Explore subagent, which returns a short brief.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')
# A subagent's hook input carries agent_id; the sweep and the briefs read
# tickets on purpose, so the checks after the first hold only in the main
# session.
agent=$(printf '%s' "$input" | jq -r '.agent_id // ""')

# The ticket read of step 1 as a query, which `npm run -s ticket` replaces;
# still let through as it stands.
READ='(.comments | map(.body)) as $c | ($c | map(test("## Agent Brief")) | rindex(true)) as $i | .title, (if $i then (.body | split("## Input from")[0]) else .body end), $c[($i // -1):][]'
use="Read a ticket with \`npm run -s ticket -- <n>\`: with an Agent Brief, it prints the body without its Input sections, then the brief and every comment after it. For one comment, \`gh issue view <n> --json comments --jq '.comments[-1].body'\`; to edit a body, save it to a file (\`gh issue view <n> --json body --jq .body > <file>\`)."

# Piped, `gh issue view --comments` prints the comments without the body.
if printf '%s' "$cmd" | grep -Eq 'gh +issue +view[^;&|]*--comments' &&
  ! printf '%s' "$cmd" | grep -Eq 'gh +issue +view[^;&|]*--json'; then
  echo "Piped, \`gh issue view --comments\` prints only the comments, without the body. $use" >&2
  exit 2
fi

[ -n "$agent" ] && exit 0

VIEW='(^|[^A-Za-z0-9_-])gh +([^;&|]* +)?issue +view( |$)'
API='(^|[^A-Za-z0-9_-])gh +api +([^;&|]* +)?[^ ]*issues/[0-9]+(/comments)?( |$|['"'"'"])'

# The --jq (or -q) filter of a statement, without its quotes; empty if none.
jqf() {
  printf '%s' "$1" | grep -Eo -- "(--jq|-q)( +|=)('[^']*'|\"[^\"]*\"|[^ ]+)" |
    head -1 | sed -E "s/^(--jq|-q)( +|=)//; s/^'(.*)'\$/\\1/; s/^\"(.*)\"\$/\\1/"
}

# Whether a statement holding a ticket read prints a body or comments. The
# statement comes with quoted text kept and its `;`, `&`, `|`, `<`, `>` masked.
prints() {
  s=$1
  # Only a `gh` that runs counts: one inside quoted text (a commit message,
  # an echo) doesn't, unless the quotes run a `$(…)` or backticks.
  bare=$(printf '%s' "$s" | sed -E "s/'[^']*'/''/g; s/\"[^\"\$\`]*\"/\"\"/g")
  j=$(jqf "$s")
  if printf '%s' "$bare" | grep -Eq "$VIEW"; then
    printf '%s' "$s" | grep -Eq -- ' (--web|-w)( |$)' && return 1
    if [ -n "$j" ]; then
      [ "$j" = BRIEF-QUERY ] && return 1
      printf '%s' "$j" | grep -Eq '^\.comments\[-?[0-9]+\]\.body$' && return 1
      printf '%s' "$j" | grep -Eq 'body|comments|^\.$'
      return
    fi
    # Without --json, a view prints the body (and with --comments, those).
    printf '%s' "$s" | grep -Eq -- '--json' || return 0
    printf '%s' "$s" | grep -Eo -- "--json( +|=)['\"]?[A-Za-z,]+" |
      grep -Eq '[ =,"'"'"'](body|comments)(,|$)'
    return
  fi
  if printf '%s' "$bare" | grep -Eq "$API"; then
    # A write (a method, or fields, which make it a POST) prints no body.
    printf '%s' "$s" | grep -Eq -- "(-X|--method)( +|=)['\"]?(POST|PATCH|PUT|DELETE)|( -f| -F| --field| --raw-field| --input)( |=)" &&
      return 1
    [ -z "$j" ] && return 0
    printf '%s' "$j" | grep -Eq 'body|^\.$'
    return
  fi
  return 1
}

# Whether a statement's output goes to a file rather than the session: a `>`
# to a file once stderr's redirects are set aside, and no `tee`.
to_file() {
  printf '%s' "$1" | grep -Eq '\| *tee( |$)' && return 1
  rest=$(printf '%s' "$1" | sed -E 's/[0-9]>&[0-9]//g; s/2>>? *[^ ]+//g')
  printf '%s' "$rest" | grep -Eo '>>? *[^ &>]+' | sed -E 's/^>>? *//' |
    grep -Evq '^/dev/(stdout|stderr|tty|fd/[12])$'
}

# The step-1 query becomes one word, so its own `|`s aren't masked into it.
# Inside quotes, `;`, `&`, `|`, `<` and `>` are text, then each statement goes
# on its own line.
statements=$(printf '%s\n' "$cmd" | awk -v q="$READ" '{
    while ((i = index($0, q)) > 0)
      $0 = substr($0, 1, i - 1) "BRIEF-QUERY" substr($0, i + length(q))
    out = ""
    for (k = 1; k <= length($0); k++) {
      c = substr($0, k, 1)
      if (c == "\047" && !dq) sq = !sq
      else if (c == "\"" && !sq) dq = !dq
      else if ((sq || dq) && index("&|;<>", c)) c = "_"
      out = out c
    }
    print out
  }' | awk '{gsub(/&&|\|\||;/, "\n"); print}')
bad=$(printf '%s\n' "$statements" | while IFS= read -r s; do
  if prints "$s" && ! to_file "$s"; then echo x; fi
done)
if [ -n "$bad" ]; then
  echo "$use" >&2
  exit 2
fi

brief="Ask an Explore subagent for a short brief on the neighbouring tickets (what each one owns that this ticket touches), rather than reading them here."
if printf '%s' "$cmd" | grep -Eq '(^|[;&|(] *)(for|while) ' &&
  printf '%s' "$cmd" | grep -Eq 'gh +issue +view'; then
  echo "$brief" >&2
  exit 2
fi
# Two or more different tickets printed in one command. A view whose output
# goes to a file (`> file`, not `2>`) isn't read here, so it doesn't count.
count=$(printf '%s' "$cmd" | grep -Eo 'gh +issue +view +[0-9]+[^;&|]*' |
  grep -Ev '(^|[^0-9])>' | grep -Eo '^gh +issue +view +[0-9]+' |
  grep -Eo '[0-9]+$' | sort -u | wc -l | tr -d ' ')
if [ "$count" -gt 1 ]; then
  echo "$brief" >&2
  exit 2
fi
exit 0
