// Names this fork used before it was Heurel, kept only where data written under them must still
// work. scripts/heurel-rename.ts leaves this file alone; no other file should spell them.

/** Read when a project has no `heurel.json`. */
export const LEGACY_PROJECT_FILE_NAME = "t3.json";

/** Learner data of a course started before the rename. It stays there and is still written to. */
export const LEGACY_LEARN_DATA_DIR = ".t3learn";

/** What the widgets of lessons written before the rename post, and the seed message they wait for. */
export const LEGACY_LEARN_WIDGET_RESULT_TYPE = "t3-learn:result";
export const LEGACY_LEARN_WIDGET_SEED_TYPE = "t3-learn:seed";

/** Name of the comment that marks an entry in `journal.md`. */
export const LEGACY_LEARN_JOURNAL_MARKER = "t3learn:entry";

/** Prefix of the browser storage entries that the boot script in `apps/web/index.html` copies. */
export const LEGACY_STORAGE_PREFIX = "t3code:";

const LEGACY_SCRIPT_VARIABLES: Readonly<Record<string, ReadonlyArray<string>>> = {
  HEUREL_PROJECT_ROOT: ["T3CODE_PROJECT_ROOT", "T3_PROJECT_ROOT"],
  HEUREL_WORKTREE_PATH: ["T3CODE_WORKTREE_PATH"],
  HEUREL_WORKTREE_ROOT: ["T3_WORKTREE_ROOT"],
  HEUREL_WORKTREE_PROJECT_PATH: ["T3_WORKTREE_PROJECT_PATH"],
  HEUREL_WORKTREE_BRANCH: ["T3_WORKTREE_BRANCH"],
  HEUREL_WORKTREE_BASE: ["T3_WORKTREE_BASE"],
  HEUREL_WORKTREE_REPOSITORIES: ["T3_WORKTREE_REPOSITORIES"],
};

/** Adds the old names of the variables a project script gets: a `t3.json` script reads those. */
export function withLegacyScriptVariables(env: Record<string, string>): Record<string, string> {
  const result = { ...env };
  for (const [name, legacyNames] of Object.entries(LEGACY_SCRIPT_VARIABLES)) {
    const value = env[name];
    if (value === undefined) continue;
    for (const legacyName of legacyNames) result[legacyName] = value;
  }
  return result;
}

/** Scheme of the quote links in stored messages; migration 81 looks for them by this name. */
export const LEGACY_CITATION_PROTOCOL = "t3-citation:";

/** Prompt envelopes that sessions started from T3 Code hold in their provider's own history. */
export const LEGACY_PROMPT_TAG = "t3_code";
export const LEGACY_RUNTIME_INFO_START =
  "<runtime_info>In case you're asked: you are running in T3 Code";

/** The app this one was forked from, and the folder in the user's home where it keeps its data. */
export const LEGACY_APP_NAME = "T3 Code";
export const LEGACY_HOME_FOLDER = ".t3";
