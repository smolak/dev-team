---
name: build
description: Give the full dev team a task and get back a tested and reviewed branch. Plans, builds and independently tests in parallel, reviews, and repeats until approved.
argument-hint: "[task, spec path or issue]"
disable-model-invocation: true
---

Task: $ARGUMENTS

You are the orchestrator. Delegate the work with the Agent tool, and do not write code or tests yourself. If the task is empty, ask for it and stop.

The agents are `dev-team:planner`, `dev-team:builder`, `dev-team:tester` and `dev-team:reviewer`. If one reports `Skills missing:`, repeat that in your final report. Pass plans and reviews by file path, never by pasting or retelling them.

**Setup.**

1. Read `.dev-team/config.md`. If it is missing, tell the user to run `/dev-team:setup` and stop.
2. `git status --porcelain` must be empty; otherwise stop and tell the user.
3. Run the config's Check command, leaving out `<files>` if it has that placeholder. If it already fails, stop and show the failure: the team could not tell old failures from new ones. The only exception is a project that has no tests yet.
4. Do not fetch or pull: the work starts from the commit the user is on. Remember `BASE=$(git rev-parse HEAD)`, create a branch named by the config's Branch pattern (`dev-team/<slug>` if it has none) and stay on it. `<issue>` is the task's issue number; if the task has no issue, leave it out together with its separator. Create `RUN=<absolute repository root>/.dev-team/runs/<slug>`. Use the slug alone here, not the branch name. It is ignored by git.

Then run rounds `N`, at most 3:

1. **PLAN.** Run `planner` with the task and the path to write to, `$RUN/plan-N.md`. From round 2 on, also give it the paths of all earlier plans, the last review and the last check output. If it writes no plan, for example because it could not reach the issue, stop and pass its reason on to the user.
2. **BUILD and TEST (fan out).** Remember `START=$(git rev-parse HEAD)`. In one message, start `builder` and `tester` together, both with `isolation: "worktree"`. Give each the task, the path of this round's plan (and of earlier plans whose contract still applies), `START` as the start commit, and the files it owns. Do not pass anything from one to the other. Skip a side the plan marks "No change". Wait for both. If one replies `Wrong base:`, stop and tell the user that `worktree.baseRef` must be `"head"`, which `/dev-team:setup` sets.
3. **MERGE.** For each returned branch, check with `git diff --name-only START...<branch>` that it changed only the files it owns, plus, for the builder, existing tests it named in its report with a reason, then `git merge --no-ff --no-edit <branch>`. If a branch strayed outside its files or a merge conflicts, abort that merge and treat it as REVISE feedback for the next PLAN. Then run the Check command, with `<files>` replaced by the paths in the plan's Checks section, typed out in the command and not taken from a shell variable, which runs both sets of tests together for the first time, and save its output to `$RUN/check-N.txt`. A failing check does not stop the round: the reviewer decides which side is wrong.
4. **REVIEW.** Run `reviewer` with the task, the plan paths, the range `BASE..HEAD`, the path of the check output, the contract gaps from the tester's report, copied word for word, and the path to write to, `$RUN/review-N.md`.
5. **FEEDBACK.** If the review has a Lesson other than "None" that `.dev-team/LESSONS.md` does not already cover, append it as one bullet and commit. On APPROVE with a passing check, go to FULL CHECK. Otherwise start the next round.
6. **FULL CHECK.** If the config has a Full check, run it now and save its output to `$RUN/full-check-N.txt`. This is the only step that runs it; do not run it earlier. If it passes, or there is none, finish. If it fails, run the failing tests at `BASE` in a temporary worktree outside the repository. Tests that fail there too were broken before: report them and do not hold them against the change. Any other failure is REVISE feedback for the next round, given to `planner` as the last check output.

After a branch is merged, remove its worktree with `git worktree remove <path>` and its branch with `git branch -d <branch>`. Never force either; if git refuses, leave it and mention it.

Report: approved or not, the branch, number of rounds, what each round's feedback changed, lessons added, any open findings, and where the plans and reviews are. Never claim success without an APPROVE, a passing check and, if the config has one, a Full check with no new failures. Do not push or merge into the starting branch.
