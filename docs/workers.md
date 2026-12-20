# How the workers cooperate

Up to eight equal workers share one run. Nobody hands out tasks: each worker claims a piece, builds it, has a peer check it, and merges it. The loop is adapted from [Agensh](https://arxiv.org/abs/2609.26781), which runs up to 1,024 agents. The paper reports small gains at 8 agents and larger ones from 32, on much bigger tasks, so use extra workers only when there is independent work for them.

## Starting a run

The session that starts the run is worker 1. It is a worker like the others, plus it opens and closes the run.

1. Prepare `claude/daily` in the main checkout, as `CLAUDE.md` says. From then on, nobody edits files there: that checkout only receives merges.
2. Count the roadmap items that are ready: not ticked, not marked "Needs Alejandro", with everything under "Needs" ticked, and with files that no other ready item changes. Call that number n.
3. Start n - 1 subagents in the background, never more than seven, named `worker-2` to `worker-8`. Give each the same prompt: "You are worker-N. Read CLAUDE.md and docs/workers.md, then follow the loop." If n is 1, work alone.
4. When a merge makes more items ready than there are workers running, start more, up to the limit.

Eight at once is the limit, worker 1 and checkers included. The environment may set a lower one: if a subagent is refused, go on with those you have. Subagents do not start subagents.

## The board

The board is one append-only file that all worktrees of this clone can see. It is never committed.

```bash
BOARD="$(git rev-parse --path-format=absolute --git-common-dir)/board.log"
echo "worker-2 | CLAIM | roadmap H2 | files: scripts/make-race-files.ts" >> "$BOARD"
```

One line per entry, one `echo` per line, never rewrite the file. Entry types:

| Type | Use it for |
| --- | --- |
| `CLAIM` | The piece you are taking and the files you expect to change. |
| `FACT` | Something you confirmed that others can reuse. |
| `FAIL` | Something you tried that does not work. The most useful entry: nobody repeats it. |
| `READY` | Branch and commit waiting for a check, with the command that proves it works. |
| `CHECKED` | A peer's commit you checked, and how. |
| `DONE` | What was merged: files, idea, evidence. |

The repository is public, but so are the journal and the pull request built from this board: no personal data or secrets here either.

## The loop

1. **Gather context.** Read the board, the roadmap and the latest `claude/daily`.
2. **Claim.** Append a `CLAIM`, then read the board again. If an earlier line claims the same piece or the same files, yours loses: append that you drop it and choose another. An item is also ready when the board shows a `DONE` for everything it needs. If nothing is ready, skip to step 6.
3. **Build** in your own worktree, outside the main checkout: `git worktree add -b worker-N/<topic> ../worker-N-<topic> claude/daily`. `README.md`, lockfiles and generated files such as results tables are shared, so leave them out of your claim and change only what your piece needs. Post each `FACT` and `FAIL` when you find it, not at the end. Do not edit `ROADMAP.md` or `JOURNAL.md`: put splits, results and anything marked "Needs Alejandro" on the board, and worker 1 writes them down once.
4. **Verify.** Merge the latest `claude/daily` into your branch, regenerate generated files instead of merging them by hand, run all the tests, confirm the item's "Done when", commit and append `READY`.
5. **Merge, after a peer's check.** The author never checks their own work. The peer reads the diff, runs the tests on that exact commit, tries to break it, and appends `CHECKED` or a `FAIL` with the case that breaks it. After `CHECKED`, run `git merge --ff-only worker-N/<topic>` in the main checkout and append `DONE`. If git refuses, `claude/daily` has moved: merge it into your branch, run all the tests and try again. Ask for a new check only if you had to resolve a conflict or change code; otherwise the first one stands.
6. **Help, then repeat.** Check any `READY` that has no `CHECKED`, after claiming the check on the board so two peers do not do the same one. Then go back to step 1 for another piece. Stop after three merged pieces, or when nothing is ready and nothing waits for a check.

Alejandro reviews everything, so two checked pieces beat three rushed ones.

Run one heavy job at a time, such as model training or a full data download: the workers share one machine. Claim it as `CLAIM | heavy job`.

## Closing a run

Worker 1 waits for the others and then:

1. Checks any `READY` still waiting. If its own piece has no peer left, it asks one subagent to check it.
2. Leaves unchecked or unfinished work out of `claude/daily` and writes it down as next.
3. Runs all the tests on `claude/daily`.
4. Updates `ROADMAP.md`, and writes one journal entry that keeps every `FACT` and `FAIL` worth knowing next time. The board is lost when the session ends.
5. Pushes `claude/daily` only, never the `worker-N/` branches, and updates the pull request. The description lists each piece with its commit, how to check it and who checked it. If GitHub refuses the push because it changes `.github/workflows/`, revert those commits, push the rest and mark it "Needs Alejandro".

If subagents are not available in the session, worker 1 does one piece alone, checks it with a fresh read of the diff, and says in the journal that no peer checked it.
