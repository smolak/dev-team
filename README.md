# dev-team examples

Code written by an earlier version of [dev-team](https://github.com/smolak/dev-team), each piece from a one-paragraph task. Nothing here is needed to use the plugin.

| File | Task |
|---|---|
| `src/duration.js` | parse `"1h30m"` into milliseconds and format it back |
| `src/slug.js` | turn a title into a URL slug, including Polish characters |
| `src/semver.js` | compare two versions by semver 2.0.0 precedence |
| `scripts/tdd-replay.js` | check from git history that commits were made test-first |

`semver` and `tdd-replay` have two sets of tests: the builder's own (`*.test.js`) and the independent tester's (`*.acceptance.test.js`). `tdd-replay` took two rounds: with all tests passing, the first review still found three bugs.

Run all tests with `./check.sh`. It needs Node and git, and nothing to install.

## tdd-replay

```bash
node scripts/tdd-replay.js <git-range>    # for example main..HEAD, or HEAD for the whole history
```

For every commit in the range that changes `test/**/*.test.js` files, it runs those files on the parent's code (with the commit's whole `test/` directory) and on the commit's own code. Commits are listed oldest first, without merges. Other commits only appear in the `skipped` count.

| Result | Meaning |
|---|---|
| `red-green` | a real cycle: the tests fail on the parent's code and pass on the commit's |
| `not red` | the tests already pass on the parent's code |
| `not green` | the tests fail on the commit's own code |
| `no tests` | the commit only deletes tests, or in some file not a single test passed (empty file, only `skip` or `todo`, early exit) |

Exit codes: `0` when every checked commit is `red-green` or there was nothing to check, `1` when any is not, `2` for bad usage, a bad range, a shallow clone or a failure of the tool. A range that names something other than a commit, such as `HEAD:file`, also gives `2`. A signal gives `129` (SIGHUP), `130` (SIGINT) or `143` (SIGTERM).

- An independent tester's commits are reported as `not green`, because the code is not in them yet. That is correct, not a bug.
- Tests run in fresh clones in a temporary directory, so your repository stays untouched. Files outside git, such as `node_modules/`, are not there.
- A test file that runs longer than 60 seconds counts as failing.
