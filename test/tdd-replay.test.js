import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../scripts/tdd-replay.js', import.meta.url));
const USAGE = 'Usage: node scripts/tdd-replay.js <git-range>\n';

function cleanEnv(extra = {}) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extra };
  if (!('NODE_TEST_CONTEXT' in extra)) delete env.NODE_TEST_CONTEXT;
  return env;
}

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-fixture-')));
  t.after(() => {
    // Read-only directories that the tool failed to remove would break this too.
    spawnSync('chmod', ['-R', 'u+rwX', dir]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// Runs the tool with a private TMPDIR and checks that nothing is left in it.
function replay(t, cwd, args, env = {}) {
  const tmp = tempDir(t);
  const result = spawnSync(process.execPath, [TOOL, ...args], {
    cwd,
    encoding: 'utf8',
    env: cleanEnv({ TMPDIR: tmp, ...env }),
  });
  assert.deepEqual(fs.readdirSync(tmp), [], 'temporary files left behind');
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

for (const [name, args] of [
  ['no argument', []],
  ['two arguments', ['HEAD', 'HEAD']],
  ['an empty argument', ['']],
  ['an option', ['--all']],
]) {
  test(`usage error: ${name}`, (t) => {
    assert.deepEqual(replay(t, tempDir(t), args), { status: 2, stdout: '', stderr: USAGE });
  });
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: cleanEnv() });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trimEnd();
}

function emptyRepo(t) {
  const dir = tempDir(t);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Fixture');
  git(dir, 'config', 'user.email', 'fixture@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}

// A repository with one commit that has no tests.
function repo(t) {
  const dir = emptyRepo(t);
  commit(dir, 'Start', { 'package.json': '{ "type": "module" }\n' });
  return dir;
}

// Writes the files (null deletes one), commits them and returns the short hash.
function commit(dir, title, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    if (content === null) {
      fs.rmSync(file);
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', title);
  return git(dir, 'rev-parse', '--short', 'HEAD');
}

for (const range of ['nope..HEAD', 'HEAD:package.json', 'HEAD^{tree}', 'HEAD^{tree}..HEAD']) {
  test(`a bad range is an error: ${range}`, (t) => {
    const result = replay(t, repo(t), [range]);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Error: .+\n$/);
  });
}

test('running outside a git repository is an error', (t) => {
  const result = replay(t, tempDir(t), ['HEAD']);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^Error: .+\n$/);
});

test('an empty range has nothing to check', (t) => {
  assert.deepEqual(replay(t, repo(t), ['HEAD..HEAD']), {
    status: 0,
    stdout: 'Checked: 0, red-green: 0, not red-green: 0, skipped: 0\n',
    stderr: '',
  });
});

const ADD = 'export const add = (a, b) => a + b;\n';
const ADD_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/add.js';
test('adds', () => assert.equal(add(2, 3), 5));
`;

test('code and its test in one commit are a red-green cycle', (t) => {
  const dir = repo(t);
  const hash = commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD']), {
    status: 0,
    stdout: `${hash} Add add(): red-green\nChecked: 1, red-green: 1, not red-green: 0, skipped: 0\n`,
    stderr: '',
  });
});

test('a passing test for code the parent already has is not red', (t) => {
  const dir = repo(t);
  commit(dir, 'Add code', { 'src/add.js': ADD });
  const hash = commit(dir, 'Test it later', { 'test/add.test.js': ADD_TEST });
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD']), {
    status: 1,
    stdout: `${hash} Test it later: not red\nChecked: 1, red-green: 0, not red-green: 1, skipped: 0\n`,
    stderr: '',
  });
});

test('a test that fails on its own commit is not green', (t) => {
  const dir = repo(t);
  const hash = commit(dir, 'Test missing code', { 'test/add.test.js': ADD_TEST });
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD']), {
    status: 1,
    stdout: `${hash} Test missing code: not green\nChecked: 1, red-green: 0, not red-green: 1, skipped: 0\n`,
    stderr: '',
  });
});

// One commit with working code, whose test files are given.
function verdictFor(t, tests) {
  const dir = repo(t);
  const hash = commit(dir, 'Add add()', { 'src/add.js': ADD, ...tests });
  const result = replay(t, dir, ['HEAD~1..HEAD']);
  const [line, summary] = result.stdout.split('\n');
  assert.ok(line.startsWith(`${hash} Add add(): `), result.stdout + result.stderr);
  return { status: result.status, verdict: line.split(': ').at(-1), summary };
}

const NO_TESTS = {
  status: 1,
  verdict: 'no tests',
  summary: 'Checked: 1, red-green: 0, not red-green: 1, skipped: 0',
};

const IMPORTS = "import { test } from 'node:test';\nimport { add } from '../src/add.js';\n";

for (const [name, tests] of [
  ['an empty test file', { 'test/add.test.js': '' }],
  ['only skipped and todo tests', {
    'test/add.test.js': `${IMPORTS}test.skip('a', () => add());\ntest.todo('b');\n`,
  }],
  ['exiting before the tests finish', {
    'test/add.test.js': `${IMPORTS}test('a', () => add());\ntest('b', () => process.exit(0));\n`,
  }],
  ['a diagnostic that looks like a summary, then exiting early', {
    'test/add.test.js': `${IMPORTS}test('a', (t) => { add(); t.diagnostic('pass 5'); });
test('b', async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  process.exit(0);
});
`,
  }],
  ['a real test file next to an empty one', {
    'test/add.test.js': ADD_TEST, 'test/empty.test.js': '',
  }],
]) {
  test(`no tests: ${name}`, (t) => {
    assert.deepEqual(verdictFor(t, tests), NO_TESTS);
  });
}

test('a read-only directory left by a test is removed', (t) => {
  assert.deepEqual(verdictFor(t, {
    'test/add.test.js': `import fs from 'node:fs';
${ADD_TEST}fs.mkdirSync('ro');
fs.writeFileSync('ro/f', '');
fs.chmodSync('ro', 0o555);
`,
  }), {
    status: 0,
    verdict: 'red-green',
    summary: 'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
  });
});

test('a replayed test sees no git remotes', (t) => {
  assert.deepEqual(verdictFor(t, {
    'test/add.test.js': `import { execFileSync } from 'node:child_process';
${ADD_TEST}test('no remotes', () => assert.equal(execFileSync('git', ['remote'], { encoding: 'utf8' }), ''));
`,
  }), {
    status: 0,
    verdict: 'red-green',
    summary: 'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
  });
});

test('a commit that only deletes tests is no tests', (t) => {
  const dir = repo(t);
  commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  const hash = commit(dir, 'Drop test', { 'test/add.test.js': null });
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD']), {
    status: 1,
    stdout: `${hash} Drop test: no tests\nChecked: 1, red-green: 0, not red-green: 1, skipped: 0\n`,
    stderr: '',
  });
});

test('commits are listed oldest first, others are skipped and merges ignored', (t) => {
  const dir = repo(t);
  const first = commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  git(dir, 'checkout', '-q', '-b', 'side');
  const second = commit(dir, 'Test: add again', {
    'test/deep/again.test.js': ADD_TEST.replace('../src', '../../src'),
  });
  git(dir, 'checkout', '-q', 'main');
  commit(dir, 'Document', { 'README.md': 'add\n' });
  git(dir, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
  commit(dir, 'Change helper', { 'test/helper.js': '' });
  const third = commit(dir, 'Add sub()', {
    'src/sub.js': ADD,
    'test/sub.test.js': ADD_TEST.replace('add.js', 'sub.js'),
  });
  assert.deepEqual(replay(t, dir, ['HEAD~5..HEAD']), {
    status: 1,
    stdout: `${first} Add add(): red-green
${second} Test: add again: not red
${third} Add sub(): red-green
Checked: 3, red-green: 2, not red-green: 1, skipped: 2
`,
    stderr: '',
  });
});

test('a root commit is replayed on an empty tree', (t) => {
  const dir = emptyRepo(t);
  const hash = commit(dir, 'Root', {
    'package.json': '{ "type": "module" }\n', 'src/add.js': ADD, 'test/add.test.js': ADD_TEST,
  });
  assert.deepEqual(replay(t, dir, ['HEAD']), {
    status: 0,
    stdout: `${hash} Root: red-green\nChecked: 1, red-green: 1, not red-green: 0, skipped: 0\n`,
    stderr: '',
  });
});

test("the parent's code is tested with the commit's own helpers", (t) => {
  const dir = repo(t);
  commit(dir, 'Add code', { 'src/add.js': ADD, 'test/old.js': '' });
  const hash = commit(dir, 'Test it later', {
    'test/old.js': null,
    'test/helper.js': `import fs from 'node:fs';
export const five = fs.existsSync(new URL('./old.js', import.meta.url)) ? 'stale test/' : 5;
`,
    'test/add.test.js': `import { five } from './helper.js';\n${ADD_TEST.replace('5)', 'five)')}`,
  });
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD']), {
    status: 1,
    stdout: `${hash} Test it later: not red\nChecked: 1, red-green: 0, not red-green: 1, skipped: 0\n`,
    stderr: '',
  });
});

test('a shallow repository is an error', (t) => {
  const dir = repo(t);
  commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  const shallow = path.join(tempDir(t), 'shallow');
  git(dir, 'clone', '-q', '--depth', '1', `file://${dir}`, shallow);
  const result = replay(t, shallow, ['HEAD']);
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^Error: .*shallow.*\n$/);
});

test("the caller's test runner and git variables do not leak in", (t) => {
  const dir = repo(t);
  const hash = commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  fs.writeFileSync(path.join(dir, 'staged.txt'), 'staged\n');
  git(dir, 'add', 'staged.txt');
  const index = path.join(dir, '.git', 'index');
  const before = fs.readFileSync(index);
  const env = { NODE_TEST_CONTEXT: 'child-v8', GIT_INDEX_FILE: index };
  assert.deepEqual(replay(t, dir, ['HEAD~1..HEAD'], env), {
    status: 0,
    stdout: `${hash} Add add(): red-green\nChecked: 1, red-green: 1, not red-green: 0, skipped: 0\n`,
    stderr: '',
  });
  assert.deepEqual(fs.readFileSync(index), before);
});

for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
  test(`${signal} kills the running test and cleans up`, async (t) => {
    const dir = repo(t);
    const pidFile = path.join(tempDir(t), 'pid');
    commit(dir, 'Slow', {
      'test/slow.test.js': `import fs from 'node:fs';
import { test } from 'node:test';
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
test('slow', () => new Promise((resolve) => setTimeout(resolve, 20_000)));
`,
    });
    const tmp = tempDir(t);
    const child = spawn(process.execPath, [TOOL, 'HEAD~1..HEAD'], {
      cwd: dir, env: cleanEnv({ TMPDIR: tmp }), stdio: 'ignore',
    });
    const exited = new Promise((resolve) => {
      child.on('exit', (status, killedBy) => resolve({ status, killedBy }));
    });
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(pidFile) || fs.readFileSync(pidFile, 'utf8') === '') {
      assert.ok(Date.now() < deadline, 'the slow test never started');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    child.kill(signal);
    assert.deepEqual(await exited, { status: code, killedBy: null });
    assert.deepEqual(fs.readdirSync(tmp), []);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });
}

test('a closed stdout is an error of the tool, not a verdict', async (t) => {
  const dir = repo(t);
  commit(dir, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
  const tmp = tempDir(t);
  const child = spawn(process.execPath, [TOOL, 'HEAD~1..HEAD'], {
    cwd: dir, env: cleanEnv({ TMPDIR: tmp }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.destroy();
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const status = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(status, 2);
  assert.match(stderr, /^Error: .+\n$/);
  assert.deepEqual(fs.readdirSync(tmp), []);
});
