/**
 * The environment without git's own variables, which a git hook running the
 * suite passes on: under `git commit -a`, `GIT_INDEX_FILE` names the outer
 * repo's index by its full path, and a scratch repo would use it.
 */
export const gitFreeEnv: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);
