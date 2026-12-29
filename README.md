# dev-team

A small dev team for Claude Code. Give it a task, get back a tested and reviewed change on its own branch. It works in any git repository.

How the full team works:

```
          ┌─> BUILD ─┐
PLAN ─────┤          ├──> MERGE ──> REVIEW ──> done (APPROVE)
  ^       └─> TEST ──┘                 │
  └──────────── FEEDBACK (REVISE) ─────┘
```

## Install

Once per computer:

```bash
claude plugin marketplace add smolak/dev-team
```

```bash
claude plugin install dev-team@dev-team
```

The agents also use [Matt Pocock's skills](https://github.com/mattpocock/skills), which are recommended but not required. Without them the agents still work, but lose that guidance and say so on a `Skills missing:` line.

```bash
claude plugin marketplace add mattpocock/skills
```

```bash
claude plugin install mattpocock-skills@mattpocock
```

Their own `/setup-matt-pocock-skills` is not needed. If you have run it in a repository, `dev-team` uses what it wrote: `docs/agents/issue-tracker.md` to find an issue given as the task, and `docs/agents/domain.md` to find the glossary and ADRs. Without it, issues are looked up on the host of your git remote, GitHub (`gh`) or GitLab (`glab`).

## Use

In each repository, once:

```
/dev-team:setup
```

Setup detects the test framework and commands, writes them to `.dev-team/config.md`, overwrites nothing, and proves the commands in a clean worktree. Commit the result: the agents work in worktrees, which only contain committed files.

If the full test suite is slow, setup splits it in two: a quick `Check`, which the team runs again and again, and a `Full check`, which runs once, after the review approves. A config written before 0.2.0 has no `Full check` or `Branch` line and works as before; run setup again to add them.

Then:

| Command | When |
|---|---|
| `/dev-team:build <task>` | the full team: a builder (TDD) and an independent tester in parallel, with review feedback going back into the plan |
| `/dev-team:quick <task>` | small tasks: no separate tester, the builder revises until the review passes |

A task can be plain text, a path to a spec, or an issue. Both commands need a clean git tree and passing tests, work on a new branch named by the pattern in the config, stop after 3 rounds or revisions, and never push or merge into the branch you started from.

## What it adds to your repository

| File | Purpose |
|---|---|
| `.dev-team/config.md` | test commands, branch name pattern and conventions; edit it freely |
| `.dev-team/LESSONS.md` | rules learned from reviews of this project; the planner reads them before every plan |
| `.dev-team/runs/` | plans, check output and reviews of each run; ignored by git |
| `.claude/settings.json` | `worktree.baseRef: "head"`, so that the second round sees the first |
| `.gitignore` | `.claude/worktrees/` |

## The team

| Step | Agent | Matt Pocock's skill |
|---|---|---|
| PLAN | `planner` | `codebase-design`: the interface and its seams, which is where the tests go |
| BUILD | `builder` | `tdd`: red → green, one commit per cycle |
| TEST | `tester` | `tdd`: what a good test is, without the red → green loop |
| REVISE | `builder` | `diagnosing-bugs`, when the cause of a failure is not obvious |
| REVIEW | `reviewer` | `code-review`: Standards and Spec in two sub-agents, then its own checks and verdict |

The planner, the builder and the reviewer run on your session's model. The tester and the reviewer's two sub-agents run on Sonnet, to use less of your limit: the tester works from an exact contract, and the reviewer confirms every sub-agent finding before it blocks on it.

The builder and the tester never see each other's work, so `/dev-team:build` produces two sets of tests that first meet at MERGE. Some overlap is intended. A mistake in the plan itself passes both sets, which is why REVIEW also compares the result with the original task.

## Limitations

- Claude moves between the steps by following the skill's instructions, not hard-coded logic.
- `planner` and `reviewer` have Bash and Write, so not changing your project is an instruction to them, not something enforced.
- In `claude -p`, set `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0`. By default it waits at most 10 minutes for agents in the background, then stops them and still exits with code 0. An interactive session does not need this.
- One round of `/dev-team:build` is at least six agent runs. For small edits, use a normal session.
- Worktrees do not contain files ignored by git, such as `.env` or `node_modules`. The Prepare command in the config installs dependencies.
- The tester's commit fails its tests until it is merged with the code. If a commit hook runs the tests, setup asks whether the tester may bypass it.

## Examples

The [`examples`](https://github.com/smolak/dev-team/tree/examples) branch has code written by an earlier version of this team.

## Development

Load a local checkout for one session with `claude --plugin-dir <path>`, and check it with `claude plugin validate <path>`.

## License

[MIT](LICENSE)
