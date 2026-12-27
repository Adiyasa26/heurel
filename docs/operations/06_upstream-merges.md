# Merging T3 Code updates

Heurel is a renamed copy of [T3 Code](https://github.com/pingdotgg/t3code). Merging upstream directly conflicts in almost every file, because upstream still says `@t3tools/*`, `T3CODE_*` and `t3`. So rename the upstream tree first with [`scripts/heurel-rename.ts`](../../scripts/heurel-rename.ts), then merge the renamed copy.

The renamed copies live on their own branch, `upstream-renamed`. Nobody edits it by hand. Each of its commits is one upstream version run through the script, so Git compares renamed with renamed and sees only what upstream really changed.

## Steps

Run these from a clean, up-to-date checkout with its dependencies installed.

1. Get upstream into a separate folder and rename it there:

   ```sh
   git fetch upstream
   git worktree add --detach ../heurel-upstream upstream/main
   node scripts/heurel-rename.ts ../heurel-upstream
   node scripts/heurel-rename.ts ../heurel-upstream --check
   ```

2. Store the result as the next commit of `upstream-renamed`. The two parents are the previous renamed version and the upstream commit it came from. Put the printed tree id and commit id in place of `<tree>` and `<commit>`:

   ```sh
   git -C ../heurel-upstream add -A
   git -C ../heurel-upstream write-tree
   git commit-tree <tree> -p upstream-renamed -p upstream/main -m "chore: rename upstream to Heurel"
   git branch -f upstream-renamed <commit>
   git worktree remove --force ../heurel-upstream
   ```

3. Merge it on a branch and fix the conflicts:

   ```sh
   git switch -c merge-upstream
   git merge upstream-renamed
   ```

   In `src/i18n/translations`, keep the entries of both sides, then run `vp run i18n:generate`, which drops the ones no longer used.

4. Run `vp i`, `vp run check` and `vp run i18n:check`, then the tests of the packages that had conflicts.

5. Merge the branch into `master` with a merge commit, and push `upstream-renamed` too. **Never squash or rebase it.** A squash drops the link to `upstream-renamed`, and the next update then conflicts everywhere again.

## The first time

The rename itself has to be tied to `upstream-renamed` once. Rename the upstream commit that `master` was last merged with, store it, and record it as already merged:

```sh
git worktree add --detach ../heurel-upstream ece70dd84b
node scripts/heurel-rename.ts ../heurel-upstream
git -C ../heurel-upstream add -A
git -C ../heurel-upstream write-tree
git commit-tree <tree> -p ece70dd84b -m "chore: rename upstream ece70dd84b to Heurel"
git branch upstream-renamed <commit>
git worktree remove --force ../heurel-upstream
git merge -s ours upstream-renamed
```

Run the last command on the branch that has the rename committed. `-s ours` changes no files.

## What the script cannot decide

Look through the merged changes for these:

- **New addresses.** An address of T3's own services becomes one ending in `heurel.invalid`, which never resolves. Search the merge for `heurel.invalid` and hide whatever shows or calls a new one. T3 Tools' store, team, Clerk and project ids must not come back either.
- **Default ports.** Heurel uses 4773, 6733 (dev web) and 14773 (dev server), so it can run beside T3 Code on 3773, 5733 and 13773. Keep ours in a conflict, and change any new default or help text that brings an old one. Tests and stories keep the old numbers as example addresses.
- **Names in saved data.** Old threads, courses and settings still say `t3`. The names we read for them are in [`legacyNames.ts`](../../packages/shared/src/legacyNames.ts). If a new upstream migration looks for a stored `t3` name, that name must stay: add it to `STORED_NAMES` in the rules.
- **Migrations.** Never change the number or name of a migration that has already run.
- **Workflows.** Jobs that only run in `pingdotgg/t3code` keep that check, so they stay off here. Do not point them at this repository until it has its own secrets and store accounts.
- **Pictures and other binary files.** The script only reads text. A new or changed logo, icon or screenshot from upstream must be replaced. A compiled file keeps the names it was built with, so the code that loads it must keep them too (`t3_write_pty` in the terminal is one). The recorded prompts in `evals/mcp-tool-use/templates/` were renamed by hand.
- **Wrapped.** Its numbers describe T3 Code's users, so Heurel hides it with [`WRAPPED_ENABLED`](../../packages/shared/src/wrappedEnabled.ts). Check that switch at any new way to open it, and leave its section out of `docs/user/usage.md`.
- **Copy.** Read new text that talks about T3 Code as a company or a service, not only as an app.

When the script gets a name wrong, fix the rule in [`heurel-rename-rules.ts`](../../scripts/lib/heurel-rename-rules.ts), not the renamed file. To keep an old name on one line on purpose, add a comment with `heurel-rename: keep` to that line. The licence, `TRADEMARK.md`, `.repos/` and links to upstream issues are never renamed.
