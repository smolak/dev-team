---
name: setup
description: Prepare the current repository for dev-team by detecting its test setup and writing .dev-team/config.md. Safe to run again.
argument-hint: "[anything the detection should know]"
disable-model-invocation: true
---

Prepare this repository for `/dev-team:build` and `/dev-team:quick`. Extra information from the user: $ARGUMENTS

Never overwrite or reformat what is already there. If a file below exists, add only what is missing, keep its formatting, and show the user any value you would replace. On a repeated run, check the existing config against the repository, propose corrections for stale values, and redo the proof.

## 1. Look

- It must be a git repository with at least one commit. If not, say so and stop.
- If `.gitignore`, `.claude/settings.json` or anything in `.dev-team/` has uncommitted changes, stop and ask the user to commit or stash them first. Otherwise their edits would end up in the setup commit.
- Find out how the project is really tested: CI workflows first (they show the commands that work from a clean checkout), then package scripts, Makefile and the like, CONTRIBUTING.md, CLAUDE.md, and the existing tests.
- Find the test framework, where tests live and how they are named, how to run one file, how dependencies are installed, and whether commit hooks run tests or type checks.
- Find out how branches are named: CONTRIBUTING.md, CLAUDE.md, then the names of recent branches.
- Time the project's full test command. The team runs Check at least four times per task, so a slow one is paid for every time.
- In a monorepo, find out which package the user means. One config covers one Check command.

Ask the user only what the repository cannot answer, in one go.

## 2. Write `.dev-team/config.md`

Use exactly this shape. Commands run from the repository root. Replace every `<...>` except these, which stay as placeholders: `<file>` (a path from the repository root), `<files>` (several, separated by spaces), `<name>` (the thing under test), `<issue>` (an issue number) and `<slug>` (a short kebab-case summary). Write a plain `none` where there is no command.

```markdown
# dev-team

- Prepare: `<command that makes a fresh checkout ready to run tests>` or none
- Check: `<the quick command, run many times per task; may contain <files>>`
- Full check: `<the complete command, run once at the end>` or none
- One test file: `<command with <file>>`
- Framework: <name>
- Builder's tests: `<path pattern with <name>>`
- Acceptance tests: `<path pattern with <name>>`
- Tester may bypass commit hooks: no
- Branch: `dev-team/<slug>`

## Notes

<only what an agent would get wrong without being told; otherwise "None">
```

- **Prepare** matters because the builder and the tester work in fresh worktrees without ignored files such as `node_modules`, virtual environments or `.env`. It must be safe to repeat and must not need secrets. If tests need an ignored file, say so in Notes and to the user.
- **Check** must run both the builder's and the acceptance tests, exit non-zero on failure, and terminate (no watch mode). Prefer the project's own command. Include lint or type checks only if they pass today.
- **Full check** is for a project whose complete tests take more than about two minutes. Put the complete command here, and make Check a quick part of it: type checks, unit tests, and `<files>`, which the team replaces with the test files that matter for the task. Everything Check runs must also be in Full check. If the complete tests are quick, make them the Check and write `none` here. Leave out of both what needs services or secrets a worktree does not have, and name it in Notes.
- **Branch** follows the project's own convention, for example `feature/<issue>-<slug>`. If it has none, keep `dev-team/<slug>`.
- **Acceptance tests** need a pattern that the Check command picks up, by itself or through `<files>`, that Full check picks up by itself, and that differs from the builder's. Follow the project's naming; if it has no convention for them, add `acceptance` to the builder's pattern in the project's style.
- **Bypass** stays "no" unless a commit hook runs the tests or checks imports. The tester commits tests before the code exists, so such a hook would reject them. In that case ask the user.

## 3. Write the rest

- `.dev-team/LESSONS.md`, if missing: a `# Lessons` heading and one line saying that the planner reads these rules, learned from reviews, before every plan.
- `.dev-team/.gitignore` containing `runs/`.
- `.gitignore`: add `.claude/worktrees/` if it is not already ignored.
- `.claude/settings.json`: set `worktree.baseRef` to `"head"` and keep everything else; create the file if it is missing. Without it, worktrees start from the default branch and the second round would not see the first. If it is already set to something else, ask.

## 4. Prove it

Commands in the config must work from a clean checkout, so test them in one. The config is not committed yet, so take the commands from your own copy.

1. `git worktree add --detach <temporary directory outside the repository> HEAD`
2. Run Prepare there, unless it is `none`, then Check without `<files>`, then Full check, unless it is `none`. They must pass. Tell the user how long each took.
3. Add a small, deliberately failing test at a path that fits the acceptance pattern, and run Check again, with that file as `<files>` if it has the placeholder. It must fail because of that test. If there is a Full check, make sure it collects the file too; listing the tests is enough when the framework can do that. If it still passes, Check does not pick the pattern up, and the acceptance tests would silently never run: fix the pattern or the command. Run the One test file command on the same file, then delete it.
4. `git worktree remove <that directory>`; use `--force` only on this directory, which you created, and only because Prepare left files in it.

If Check fails there, find out why. A wrong command is yours to fix. Tests that already fail are the user's to know about: report them, and do not change the project's code.

If the project has no tests yet, only step 3 proves anything; say so.

The proof still uses this machine's globally installed tools. If CI uses a different language version, or Check might be passing thanks to global packages, tell the user.

## 5. Finish

Show `git status --short` and the config, and say what was detected, what was assumed and what failed. If the `mattpocock-skills` plugin is not available, say that the agents work without it but lose the TDD, design and review guidance.

The team needs a clean tree, and its worktrees only see committed files, so these files must be committed before the first run. Ask before committing, commit only these files, and follow the message style of the repository's history. If nothing changed, there is nothing to commit.
