// Replays test-changing commits from git history and reports whether each one
// is a real red-green cycle. Usage: node scripts/tdd-replay.js <git-range>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEST_TIMEOUT_MS = 60_000;

// The environment of every child process, see cleanEnv().
const env = { ...process.env };

let running = null; // the child process of the moment, there is never more than one
let stopCode = null; // the exit code once a signal asked the tool to stop

function stop(code) {
  stopCode ??= code;
  if (running) killGroup(running);
}

// Children lead their own process group, so this also reaches what they started.
function killGroup(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The whole group is already gone.
  }
}

// Runs a command to its end and returns its exit code, null if a signal killed it.
function run(command, args, options, onStart = () => {}) {
  return new Promise((resolve, reject) => {
    if (stopCode !== null) throw new Error('stopped');
    const child = spawn(command, args, { ...options, env, detached: true });
    running = child;
    child.on('error', reject);
    child.on('exit', () => killGroup(child));
    child.on('close', (code) => {
      running = null;
      if (stopCode === null) resolve(code);
      else reject(new Error('stopped'));
    });
    onStart(child);
  });
}

// Runs git without the user's hooks and returns its stdout.
async function git(cwd, ...args) {
  const config = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
  let stdout = '';
  let stderr = '';
  const code = await run('git', [...config, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }, (child) => {
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  });
  if (code !== 0) throw new Error(stderr.trim() || `git ${args[0]} failed`);
  return stdout;
}

// Drops the variables of a surrounding `node --test` run, which would silence the
// replayed tests, and those of a git hook, which would point git at the user's index.
async function cleanEnv(cwd) {
  const names = await git(cwd, 'rev-parse', '--local-env-vars');
  for (const name of ['NODE_TEST_CONTEXT', ...names.split('\n')]) delete env[name];
}

async function listCommits(cwd, range) {
  const output = await git(
    cwd, 'rev-list', '--reverse', '--topo-order', '--no-merges', '--no-commit-header',
    '--format=%H%x00%h%x00%P%x00%s', '--end-of-options', range, '--',
  );
  // rev-list accepts trees and blobs as well, and then lists nothing
  // or does not exclude them. Excluded revisions keep their `^` prefix here.
  const revisions = await git(cwd, 'rev-parse', '--revs-only', range, '--');
  for (const revision of revisions.split('\n').filter(Boolean)) {
    await git(cwd, 'rev-parse', '--verify', `${revision}^{commit}`);
  }
  return output.split('\n').filter(Boolean).map((line) => {
    const [sha, hash, parents, title] = line.split('\0');
    return { sha, hash, parent: parents.split(' ')[0], title };
  });
}

// The test files a commit adds or modifies, as paths from the repository root.
// Null when the commit touches no test file at all, not even to delete one.
async function changedTests(cwd, sha) {
  const output = await git(
    cwd, 'diff-tree', '-r', '--root', '--no-commit-id', '--name-status', '-z', '--no-renames',
    sha, '--', ':(top,glob)test/**/*.test.js',
  );
  if (output === '') return null;
  const fields = output.split('\0');
  const files = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] !== 'D') files.push(fields[i + 1]);
  }
  return files;
}

// Writes nothing but the number of passing tests, once the test runner finishes.
const REPORTER = `data:text/javascript,${encodeURIComponent(`
  export default async function* (events) {
    for await (const { type, data } of events) {
      if (type === 'test:summary') yield String(data.counts.passed);
    }
  }
`)}`;

// Runs one test file on its own. Its output is discarded. The passing count comes
// from a report, because `node --test` would count an empty file as a passing test.
async function runTest(cwd, file) {
  const report = `${cwd}.passed`;
  fs.rmSync(report, { force: true });
  const args = [`--test-reporter=${REPORTER}`, `--test-reporter-destination=${report}`, file];
  let timer;
  const code = await run(process.execPath, args, { cwd, stdio: 'ignore' }, (child) => {
    timer = setTimeout(() => killGroup(child), TEST_TIMEOUT_MS);
  }).finally(() => clearTimeout(timer));
  return { failed: code !== 0, passed: countPassed(report) };
}

// The report is missing or empty when the runner did not finish or never started.
function countPassed(report) {
  if (!fs.existsSync(report)) return 0;
  return Number(fs.readFileSync(report, 'utf8'));
}

// Checks a commit out in a fresh clone, so the user's repository is only read.
// The clone has no remote, or a replayed test could push to that repository.
// Without a commit (the parent of a root commit) the clone stays empty.
async function checkOut(source, dir, sha) {
  await git(source, 'clone', '-q', '--shared', '--no-checkout', '--origin', 'origin', source, dir);
  await git(dir, 'remote', 'remove', 'origin');
  if (sha) await git(dir, 'checkout', '-q', '-f', '--detach', sha);
}

// Makes every directory in a tree writable, or its entries could not be removed.
// Symlinks are not followed, so nothing outside the tree changes.
function unlock(dir) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return;
    fs.chmodSync(dir, 0o700);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) unlock(path.join(dir, entry.name));
    }
  } catch {
    // Missing, or not ours to change: rmSync reports it if that matters.
  }
}

function removeDir(dir) {
  unlock(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

async function judge(source, workDir, commit, files) {
  if (files.length === 0) return 'no tests';

  const after = path.join(workDir, 'after');
  await checkOut(source, after, commit.sha);
  let untested = false;
  for (const file of files) {
    const { failed, passed } = await runTest(after, file);
    if (failed) return 'not green';
    if (passed === 0) untested = true;
  }
  if (untested) return 'no tests';

  const before = path.join(workDir, 'before');
  await checkOut(source, before, commit.parent);
  // All of test/, so that new helpers and fixtures come along with the tests.
  fs.rmSync(path.join(before, 'test'), { recursive: true, force: true });
  await git(before, 'checkout', '-q', commit.sha, '--', 'test');
  let red = false;
  for (const file of files) {
    if ((await runTest(before, file)).failed) red = true;
  }
  return red ? 'red-green' : 'not red';
}

async function replay(cwd, range, tempDir) {
  await cleanEnv(cwd);
  // The oldest commit of a shallow clone looks like a root commit, so its test
  // would seem to fail before the commit.
  if ((await git(cwd, 'rev-parse', '--is-shallow-repository')).trim() === 'true') {
    throw new Error('the repository is shallow, run git fetch --unshallow first');
  }
  const commits = await listCommits(cwd, range);
  const source = (await git(cwd, 'rev-parse', '--show-toplevel')).replace(/\n$/, '');
  let good = 0;
  let bad = 0;
  let skipped = 0;
  for (const commit of commits) {
    const files = await changedTests(source, commit.sha);
    if (files === null) {
      skipped += 1;
      continue;
    }
    const workDir = path.join(tempDir, commit.sha);
    const result = await judge(source, workDir, commit, files);
    removeDir(workDir);
    if (result === 'red-green') good += 1;
    else bad += 1;
    process.stdout.write(`${commit.hash} ${commit.title}: ${result}\n`);
  }
  process.stdout.write(
    `Checked: ${good + bad}, red-green: ${good}, not red-green: ${bad}, skipped: ${skipped}\n`,
  );
  return bad === 0 ? 0 : 1;
}

async function main(range) {
  let tempDir;
  try {
    try {
      tempDir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'tdd-replay-'));
      return await replay(process.cwd(), range, tempDir);
    } finally {
      if (tempDir) removeDir(tempDir);
    }
  } catch (error) {
    if (stopCode !== null) return stopCode;
    process.stderr.write(`Error: ${error.message.split('\n')[0]}\n`);
    return 2;
  }
}

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] === '' || args[0].startsWith('-')) {
  process.stderr.write('Usage: node scripts/tdd-replay.js <git-range>\n');
  process.exitCode = 2;
} else {
  process.on('SIGINT', () => stop(130));
  process.on('SIGTERM', () => stop(143));
  process.on('SIGHUP', () => stop(129));
  // Without this a reader such as `head` that leaves early would mean exit code 1.
  process.stdout.once('error', (error) => {
    process.stdout.on('error', () => {});
    process.stderr.write(`Error: ${error.message}\n`);
    stop(2);
    process.exitCode = 2;
  });
  const code = await main(args[0]);
  process.exitCode ??= code;
}
