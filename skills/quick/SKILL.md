---
name: quick
description: Give a smaller dev team a small task and get back a tested and reviewed branch. Same as build, without the independent tester.
argument-hint: "[task, spec path or issue]"
disable-model-invocation: true
---

Task: $ARGUMENTS

You are the orchestrator. Delegate the work with the Agent tool, wait for each result, and do not write code yourself. If the task is empty, ask for it and stop.

The agents are `dev-team:planner`, `dev-team:builder` and `dev-team:reviewer`. If one reports `Skills missing:`, repeat that in your final report. Pass plans and reviews by file path, never by pasting or retelling them.

1. **Setup.** Read `.dev-team/config.md`; if it is missing, tell the user to run `/dev-team:setup` and stop. `git status --porcelain` must be empty; otherwise stop and tell the user. Run the config's Check command, leaving out `<files>` if it has that placeholder; if it already fails, stop and show the failure, unless the project has no tests yet. Do not fetch or pull: the work starts from the commit the user is on. Remember `BASE=$(git rev-parse HEAD)`, create a branch named by the config's Branch pattern (`dev-team/<slug>` if it has none), and create `RUN=<absolute repository root>/.dev-team/runs/<slug>`, which is ignored by git; use the slug alone there, not the branch name. `<issue>` in the pattern is the task's issue number; if the task has no issue, leave it out together with its separator.
2. **PLAN.** Run `planner` with the task and the path to write to, `$RUN/plan-1.md`. If it writes no plan, for example because it could not reach the issue, stop and pass its reason on to the user.
3. **BUILD.** Run `builder` with the task and the plan's path. In this loop it works in the main checkout, owns both the Build and the Test files and covers the behaviours of both, test-first. There is no independent tester here.
4. **CHECK.** Run the Check command, with `<files>` replaced by the paths in the plan's Checks section, typed out in the command and not taken from a shell variable, and save its output to `$RUN/check-N.txt`. If it fails, go to REVISE. If it passes, run `reviewer` with the task, the plan's path, the range `BASE..HEAD`, the path of the check output and the path to write to, `$RUN/review-N.md`. On APPROVE, go to FULL CHECK.
5. **REVISE.** Run `builder` with the task, the plan's path and the path of the failing check output or review, then return to CHECK.
6. **FULL CHECK.** If the config has a Full check, run it now and save its output to `$RUN/full-check-N.txt`. This is the only step that runs it; do not run it earlier. If it passes, or there is none, the loop ends. If it fails, run the failing tests at `BASE` in a temporary worktree outside the repository. Tests that fail there too were broken before: report them and do not hold them against the change. Any other failure goes to REVISE.

Allow at most 3 REVISE passes. Stop earlier if the same failure comes back unchanged twice.

If a review returned a Lesson other than "None" that `.dev-team/LESSONS.md` does not already cover, append it as one bullet and commit.

Report: approved or not, the branch, number of passes, what each pass fixed, any open findings, and where the plan and reviews are. Never claim success without an APPROVE, a passing check and, if the config has one, a Full check with no new failures. Do not push or merge into the starting branch.
