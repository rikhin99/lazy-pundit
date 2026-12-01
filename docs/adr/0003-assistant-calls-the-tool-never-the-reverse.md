# An assistant calls the tool; the tool never calls an assistant

Stage 1 ruled out "driving a pundit's Claude Code or Codex subscription CLI" (#12), so LLM prose came only from the LLM provider with the operator's own key. In practice most operators have no key and run the week from an assistant such as Claude Code, which writes the blurbs. We now support that direction and only that one: an assistant runs `lazy-pundit`, reads the draft context through `prompt`, and hands its blurbs and revisions back with `draft --from` and `revise --from`, where they pass the same LLM gate as the provider's prose and are recorded as written by an assistant. The tool itself never starts `claude -p`, `codex exec` or the Agent SDK under a subscription login. Anthropic's Agent SDK docs bar third-party tools from offering claude.ai login without approval, Anthropic's legal page treats routing requests through plan credentials on a user's behalf as off limits, and OpenAI recommends API keys for programmatic Codex runs (`docs/research/claude-code-workflow.md` on branch `research/claude-code-workflow`), while an operator driving their own assistant is ordinary use of it.

## Considered options

- **Treat an assistant's prose as the pundit's own edit** (the glossary's rule until now): rejected. `check` would see it, but it would skip the LLM gate, leave no LLM prose file, and count as a week where the LLM wasn't used, so the promise that every LLM claim is gated and the demand test's LLM text kept would both miss the way most weeks are actually written.
- **Have the tool call the operator's `claude -p`**: rejected for now. It would make the flow one command, but its terms status is unclear; revisit only with a written answer from Anthropic.

## Consequences

- The tool can't retry an assistant, so a hand-in writes the sections that pass and prints a "sections to rewrite" prompt for the rest; after two retries the assistant hands them in with `--keep`, which writes the best attempts with gate failures, as an LLM draft that never passed would be.
- A hand-in makes no provider call: no spend, no LLM transcript, but an LLM prose file with each section marked as the assistant's.
- Every command an assistant runs must finish without a terminal to ask in, so each confirm has a flag (`--yes`), and the assistant gets the operator's go-ahead in chat before using it.
