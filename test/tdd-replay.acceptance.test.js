// Acceptance tests for `node scripts/tdd-replay.js <git-range>`.
// The only seam is the command line: every test spawns the tool in a throwaway
// git repository and looks at stdout, stderr, the exit code and what is left on disk.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../scripts/tdd-replay.js', import.meta.url));
const USAGE = 'Usage: node scripts/tdd-replay.js <git-range>';

// The caller's git hook variables and test-runner context must not leak into fixtures.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'NODE_TEST_CONTEXT'),
);
Object.assign(ENV, {
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.com',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.com',
});

// --- Fixture file contents ---

const PACKAGE = '{ "type": "module" }\n';
const ADD = 'export const add = (a, b) => a + b;\n';
const BROKEN_ADD = 'export const add = (a, b) => a - b;\n';
const ADD_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/add.js';
test('adds', () => assert.equal(add(2, 3), 5));
`;
const PASSING_TEST = `import { test } from 'node:test';
test('always passes', () => {});
`;
const FAILING_TEST = `import { test } from 'node:test';
test('always fails', () => { throw new Error('no'); });
`;

// --- Helpers ---

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-')));
  t.after(() => {
    restorePermissions(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}

// Keeps a directory that the tool failed to remove from breaking the fixture cleanup too.
function restorePermissions(dir) {
  fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) restorePermissions(path.join(dir, entry.name));
  }
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
}

function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    if (content === null) {
      fs.rmSync(file);
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
}

// Commits the files (null deletes one) and returns the abbreviated hash.
function commit(repo, title, files) {
  write(repo, files);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', title);
  return git(repo, 'log', '-1', '--format=%h');
}

function emptyRepo(t) {
  const repo = tempDir(t);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'commit.gpgsign', 'false');
  return repo;
}

// A repository with one commit, so that later commits have a parent.
function repoWithBase(t, files = {}) {
  const repo = emptyRepo(t);
  commit(repo, 'Base', { 'package.json': PACKAGE, 'README.md': 'base\n', ...files });
  return repo;
}

// Runs the tool with a private TMPDIR; `leftovers` is what it left in there.
function replay(t, cwd, args, env = {}) {
  const tmp = tempDir(t);
  const result = spawnSync(process.execPath, [TOOL, ...args], {
    cwd,
    env: { ...ENV, TMPDIR: tmp, ...env },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, leftovers: fs.readdirSync(tmp) };
}

function assertReplay(result, code, lines) {
  assert.deepEqual(
    { stdout: result.stdout.replace(/\n$/, '').split('\n'), code: result.code },
    { stdout: lines, code },
    `stderr: ${result.stderr}`,
  );
}

function assertError(result) {
  assert.match(result.stderr, /^Error: [^\n]+\n?$/);
  assert.equal(result.stdout, '');
  assert.equal(result.code, 2);
}

// One commit on top of `base`, replayed alone, must get `verdict` and leave nothing behind.
function assertVerdict(t, { base = {}, files, verdict }) {
  const repo = repoWithBase(t, base);
  const hash = commit(repo, 'Change', files);
  const good = verdict === 'red-green';
  const result = replay(t, repo, ['HEAD~1..HEAD']);
  assertReplay(result, good ? 0 : 1, [
    `${hash} Change: ${verdict}`,
    good
      ? 'Checked: 1, red-green: 1, not red-green: 0, skipped: 0'
      : 'Checked: 1, red-green: 0, not red-green: 1, skipped: 0',
  ]);
  assert.deepEqual(result.leftovers, []);
}

// --- Tests ---

describe('verdict for a single commit', () => {
  const cases = [
    {
      name: 'code together with a test importing it is red-green',
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST },
      verdict: 'red-green',
    },
    {
      name: 'a modified test together with the fix it needs is red-green',
      base: { 'src/add.js': BROKEN_ADD, 'test/add.test.js': PASSING_TEST },
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST },
      verdict: 'red-green',
    },
    {
      name: 'a test in a nested directory is checked',
      files: { 'src/add.js': ADD, 'test/unit/math/add.test.js': ADD_TEST.replace('../src', '../../../src') },
      verdict: 'red-green',
    },
    {
      name: 'one failing file on the parent code is enough for red',
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST, 'test/other.test.js': PASSING_TEST },
      verdict: 'red-green',
    },
    {
      name: 'deleting one test file while adding a real cycle is red-green',
      base: { 'test/old.test.js': PASSING_TEST },
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST, 'test/old.test.js': null },
      verdict: 'red-green',
    },
    {
      name: 'a failing test file that the commit does not touch is not run',
      base: { 'test/broken.test.js': FAILING_TEST },
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST },
      verdict: 'red-green',
    },
    {
      name: 'a passing test for code already in the parent is not red',
      base: { 'src/add.js': ADD },
      files: { 'test/add.test.js': ADD_TEST },
      verdict: 'not red',
    },
    {
      name: 'a renamed test is replayed under its new name',
      base: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST },
      files: { 'test/add.test.js': null, 'test/sum.test.js': ADD_TEST },
      verdict: 'not red',
    },
    {
      name: 'a new helper under test/ is available on the parent code too',
      files: {
        'test/helper.js': 'export const five = 5;\n',
        'test/five.test.js': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { five } from './helper.js';
test('five', () => assert.equal(five, 5));
`,
      },
      verdict: 'not red',
    },
    {
      name: 'a test whose code is missing is not green',
      files: { 'test/add.test.js': ADD_TEST },
      verdict: 'not green',
    },
    {
      name: 'a test whose code is wrong is not green',
      files: { 'src/add.js': BROKEN_ADD, 'test/add.test.js': ADD_TEST },
      verdict: 'not green',
    },
    {
      name: 'a test process killed by a signal is not green',
      files: { 'test/killed.test.js': `${PASSING_TEST}process.kill(process.pid, 'SIGKILL');\n` },
      verdict: 'not green',
    },
    {
      name: 'not green wins over no tests',
      files: { 'test/add.test.js': ADD_TEST, 'test/empty.test.js': '' },
      verdict: 'not green',
    },
    {
      name: 'an empty test file next to its code is no tests',
      files: { 'src/add.js': ADD, 'test/add.test.js': '' },
      verdict: 'no tests',
    },
    {
      name: 'a real cycle next to an empty test file is no tests',
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST, 'test/empty.test.js': '' },
      verdict: 'no tests',
    },
    {
      name: 'only deleting a test file is no tests',
      base: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST },
      files: { 'test/add.test.js': null },
      verdict: 'no tests',
    },
    // These import the new code, so they do fail on the parent and only the
    // missing passing test keeps them from looking like a cycle.
    {
      name: 'only skipped tests is no tests',
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST.replace("test('adds'", "test.skip('adds'") },
      verdict: 'no tests',
    },
    {
      name: 'only todo tests is no tests',
      files: { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST.replace("test('adds'", "test.todo('adds'") },
      verdict: 'no tests',
    },
    {
      name: 'process.exit(0) before the tests finish is no tests',
      files: {
        'src/add.js': ADD,
        'test/add.test.js': `import { test } from 'node:test';
import '../src/add.js';
test('never finishes', () => new Promise((resolve) => setTimeout(resolve, 5000)));
process.exit(0);
`,
      },
      verdict: 'no tests',
    },
    {
      name: 'a diagnostic that looks like a passing count does not hide an early process.exit(0)',
      files: {
        'src/add.js': ADD,
        'test/add.test.js': `import { test } from 'node:test';
import '../src/add.js';
test('x', (t) => { t.diagnostic('pass 5'); });
test('y', async () => { await new Promise((r) => setTimeout(r, 300)); process.exit(0); });
`,
      },
      verdict: 'no tests',
    },
    {
      name: 'a diagnostic that looks like a zero count does not hide a passing test',
      files: {
        'src/add.js': ADD,
        'test/add.test.js': `import { test } from 'node:test';
import '../src/add.js';
test('x', (t) => { t.diagnostic('pass 0'); });
`,
      },
      verdict: 'red-green',
    },
    {
      name: 'a diagnostic that looks like a passing count does not turn skipped tests into passing ones',
      files: {
        'src/add.js': ADD,
        'test/add.test.js': `import { test } from 'node:test';
import '../src/add.js';
test('x', (t) => { t.diagnostic('pass 5'); t.skip(); });
`,
      },
      verdict: 'no tests',
    },
    {
      name: 'a test asserting that there are no git remotes is red-green',
      files: {
        'src/add.js': ADD,
        'test/add.test.js': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import '../src/add.js';
test('no remotes', () => assert.equal(execFileSync('git', ['remote'], { encoding: 'utf8' }), ''));
`,
      },
      verdict: 'red-green',
    },
  ];
  for (const { name, ...scenario } of cases) {
    test(name, (t) => assertVerdict(t, scenario));
  }
});

describe('ranges and output', () => {
  test('a root commit with code and its test is red-green', (t) => {
    const repo = emptyRepo(t);
    const hash = commit(repo, 'Start', { 'package.json': PACKAGE, 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    assertReplay(replay(t, repo, ['HEAD']), 0, [
      `${hash} Start: red-green`,
      'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
    ]);
  });

  test('one good cycle followed by one docs commit', (t) => {
    const repo = repoWithBase(t);
    const hash = commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    commit(repo, 'Describe add()', { 'README.md': 'add\n' });
    assertReplay(replay(t, repo, ['HEAD~2..HEAD']), 0, [
      `${hash} Add add(): red-green`,
      'Checked: 1, red-green: 1, not red-green: 0, skipped: 1',
    ]);
  });

  for (const file of ['src/add.js', 'README.md', 'test/helper.js']) {
    test(`a commit changing only ${file} is skipped`, (t) => {
      const repo = repoWithBase(t);
      commit(repo, 'Change', { [file]: '// changed\n' });
      assertReplay(replay(t, repo, ['HEAD~1..HEAD']), 0, ['Checked: 0, red-green: 0, not red-green: 0, skipped: 1']);
    });
  }

  test('an empty range prints only a zero summary', (t) => {
    const repo = repoWithBase(t);
    assertReplay(replay(t, repo, ['HEAD..HEAD']), 0, ['Checked: 0, red-green: 0, not red-green: 0, skipped: 0']);
  });

  // Base, an earlier cycle tagged v1, and one more cycle.
  function repoWithTag(t) {
    const repo = repoWithBase(t);
    commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    git(repo, 'tag', '-a', '-m', 'Version 1', 'v1');
    const hash = commit(repo, 'Add two', {
      'src/two.js': 'export const two = 2;\n',
      'test/two.test.js': "import { test } from 'node:test';\nimport '../src/two.js';\ntest('loads', () => {});\n",
    });
    return { repo, hash };
  }

  for (const range of ['v1..HEAD', 'HEAD^!']) {
    test(`${range} replays only the last commit`, (t) => {
      const { repo, hash } = repoWithTag(t);
      assertReplay(replay(t, repo, [range]), 0, [
        `${hash} Add two: red-green`,
        'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
      ]);
    });
  }

  test('A...B replays the commits on either side', (t) => {
    const { repo, hash } = repoWithTag(t);
    git(repo, 'checkout', '-q', '-b', 'side', 'v1');
    commit(repo, 'Docs', { 'README.md': 'docs\n' });
    assertReplay(replay(t, repo, ['side...main']), 0, [
      `${hash} Add two: red-green`,
      'Checked: 1, red-green: 1, not red-green: 0, skipped: 1',
    ]);
  });

  test('a title is printed literally', (t) => {
    const repo = repoWithBase(t);
    const title = 'Add: 100% "zażółć" $HOME %s \\n';
    const hash = commit(repo, title, { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    assertReplay(replay(t, repo, ['HEAD~1..HEAD']), 0, [
      `${hash} ${title}: red-green`,
      'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
    ]);
  });

  test('a mixed history with a merge is listed oldest first, without the merge', (t) => {
    const repo = repoWithBase(t);
    const first = commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    git(repo, 'checkout', '-q', '-b', 'side');
    const side = commit(repo, 'Test add() again', { 'test/again.test.js': ADD_TEST });
    git(repo, 'checkout', '-q', 'main');
    commit(repo, 'Docs', { 'README.md': 'docs\n' });
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
    const missing = commit(repo, 'Test sub()', {
      'test/sub.test.js': "import { test } from 'node:test';\nimport '../src/sub.js';\ntest('loads', () => {});\n",
    });
    const last = commit(repo, 'Add mul()', {
      'src/mul.js': 'export const mul = (a, b) => a * b;\n',
      'test/mul.test.js': "import { test } from 'node:test';\nimport '../src/mul.js';\ntest('loads', () => {});\n",
    });
    // The skipped commits are Base and Docs.
    assertReplay(replay(t, repo, ['HEAD']), 1, [
      `${first} Add add(): red-green`,
      `${side} Test add() again: not red`,
      `${missing} Test sub(): not green`,
      `${last} Add mul(): red-green`,
      'Checked: 4, red-green: 2, not red-green: 2, skipped: 2',
    ]);
  });

  test('a subdirectory and a linked worktree give the same output as the root', (t) => {
    const repo = repoWithBase(t);
    const hash = commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    const linked = path.join(tempDir(t), 'linked');
    git(repo, 'worktree', 'add', '-q', '--detach', linked);
    for (const cwd of [repo, path.join(repo, 'src'), linked]) {
      assertReplay(replay(t, cwd, ['HEAD~1..HEAD']), 0, [
        `${hash} Add add(): red-green`,
        'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
      ]);
    }
  });

  test('output of the replayed tests never reaches stdout or stderr', (t) => {
    const repo = repoWithBase(t);
    const hash = commit(repo, 'Noisy', {
      'src/add.js': ADD,
      // The dynamic import keeps the noise in the failing parent run as well.
      'test/add.test.js': `import { test } from 'node:test';
console.log('NOISE-OUT');
console.error('NOISE-ERR');
test('loads', async () => { await import('../src/add.js'); });
`,
    });
    const result = replay(t, repo, ['HEAD~1..HEAD']);
    assertReplay(result, 0, [
      `${hash} Noisy: red-green`,
      'Checked: 1, red-green: 1, not red-green: 0, skipped: 0',
    ]);
    assert.doesNotMatch(result.stderr, /NOISE/);
  });

  test('verdicts are correct when started from inside a node --test run', (t) => {
    const repo = repoWithBase(t, { 'src/add.js': ADD });
    const notRed = commit(repo, 'Late test', { 'test/add.test.js': ADD_TEST });
    const good = commit(repo, 'Add two', {
      'src/two.js': 'export const two = 2;\n',
      'test/two.test.js': "import { test } from 'node:test';\nimport '../src/two.js';\ntest('loads', () => {});\n",
    });
    assertReplay(replay(t, repo, ['HEAD~2..HEAD'], { NODE_TEST_CONTEXT: 'child-v8' }), 1, [
      `${notRed} Late test: not red`,
      `${good} Add two: red-green`,
      'Checked: 2, red-green: 1, not red-green: 1, skipped: 0',
    ]);
  });
});

describe('exit code 2', () => {
  for (const args of [[], ['HEAD', 'HEAD'], [''], ['--all'], ['-1']]) {
    test(`arguments ${JSON.stringify(args)} print the usage line`, (t) => {
      const result = replay(t, repoWithBase(t), args);
      assert.equal(result.stderr.replace(/\n$/, ''), USAGE);
      assert.equal(result.stdout, '');
      assert.equal(result.code, 2);
    });
  }

  test('an unknown revision is an error', (t) => {
    assertError(replay(t, repoWithBase(t), ['nope..HEAD']));
  });

  test('a file name is not a range', (t) => {
    assertError(replay(t, repoWithBase(t), ['README.md']));
  });

  for (const range of [
    'HEAD:package.json',
    'HEAD:src',
    'HEAD^{tree}',
    ':package.json',
    'HEAD^{tree}..HEAD',
    'HEAD..HEAD:package.json',
    'tree-tag',
    'tree-tag..HEAD',
    'blob-tag',
  ]) {
    test(`${range} names something other than a commit and is an error`, (t) => {
      const repo = repoWithBase(t);
      commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
      git(repo, 'tag', '-a', '-m', 'A tree', 'tree-tag', 'HEAD^{tree}');
      git(repo, 'tag', 'blob-tag', 'HEAD:package.json');
      const result = replay(t, repo, [range]);
      assertError(result);
      assert.deepEqual(result.leftovers, []);
    });
  }

  test('a directory outside any repository is an error', (t) => {
    assertError(replay(t, tempDir(t), ['HEAD']));
  });

  test('a shallow repository is an error', (t) => {
    const repo = repoWithBase(t);
    commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    const shallow = path.join(tempDir(t), 'shallow');
    git(repo, 'clone', '-q', '--depth', '1', `file://${repo}`, shallow);
    assertError(replay(t, shallow, ['HEAD']));
  });

  test('a failure of the tool itself is an error, not a verdict', (t) => {
    const repo = repoWithBase(t);
    commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    const result = replay(t, repo, ['HEAD~1..HEAD'], { TMPDIR: path.join(tempDir(t), 'missing') });
    assert.match(result.stderr, /^Error: /m);
    assert.equal(result.code, 2);
  });
});

describe('replayed tests that leave inaccessible directories', () => {
  // The dynamic import lets the setup run on the parent's code as well, so both clones are affected.
  const leaving = (setup) => `import { test } from 'node:test';
import fs from 'node:fs';
${setup}
test('loads', async () => { await import('../src/add.js'); });
`;
  const READ_ONLY = "fs.mkdirSync('ro'); fs.writeFileSync('ro/f', ''); fs.chmodSync('ro', 0o555);";

  for (const [name, setup] of [
    ['a read-only directory', READ_ONLY],
    [
      'a nested read-only directory',
      "fs.mkdirSync('a/b', { recursive: true }); fs.writeFileSync('a/b/f', ''); fs.chmodSync('a/b', 0o555); fs.chmodSync('a', 0o555);",
    ],
    [
      'a directory with mode 000',
      "fs.mkdirSync('locked'); fs.writeFileSync('locked/f', ''); fs.chmodSync('locked', 0o000);",
    ],
    ['a read-only working directory', "fs.chmodSync('.', 0o555);"],
  ]) {
    test(`${name} is removed and the verdict is still red-green`, (t) => {
      assertVerdict(t, {
        files: { 'src/add.js': ADD, 'test/add.test.js': leaving(setup) },
        verdict: 'red-green',
      });
    });
  }

  test('a read-only directory left by a failing test is removed and the verdict is not green', (t) => {
    assertVerdict(t, { files: { 'test/add.test.js': leaving(READ_ONLY) }, verdict: 'not green' });
  });

  test('the targets of symlinks keep their contents and permissions', (t) => {
    const outside = path.join(tempDir(t), 'outside');
    const file = path.join(outside, 'keep.txt');
    write(outside, { 'keep.txt': 'keep\n' });
    fs.chmodSync(file, 0o444);
    fs.chmodSync(outside, 0o555);
    const setup = `fs.mkdirSync('ro');
fs.symlinkSync(${JSON.stringify(outside)}, 'ro/dir-link');
fs.symlinkSync(${JSON.stringify(file)}, 'ro/file-link');
fs.symlinkSync(${JSON.stringify(outside)}, 'link');
fs.chmodSync('ro', 0o555);`;
    // Checked even when the verdict is wrong, because damage outside is the worse failure.
    try {
      assertVerdict(t, {
        files: { 'src/add.js': ADD, 'test/add.test.js': leaving(setup) },
        verdict: 'red-green',
      });
    } finally {
      assert.equal(fs.statSync(outside).mode & 0o777, 0o555);
      assert.equal(fs.statSync(file).mode & 0o777, 0o444);
      assert.equal(fs.readFileSync(file, 'utf8'), 'keep\n');
    }
  });
});

describe('side effects', () => {
  function readTree(dir) {
    const files = {};
    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      const file = path.relative(dir, path.join(entry.parentPath, entry.name));
      if (entry.isFile() && file.split(path.sep)[0] !== '.git') files[file] = fs.readFileSync(path.join(dir, file), 'utf8');
    }
    return files;
  }

  // The index is read first, and status must not refresh it.
  function snapshot(repo) {
    return {
      index: fs.readFileSync(path.join(repo, '.git/index')).toString('hex'),
      head: fs.readFileSync(path.join(repo, '.git/HEAD'), 'utf8'),
      refs: git(repo, 'for-each-ref'),
      worktrees: git(repo, 'worktree', 'list', '--porcelain'),
      files: readTree(repo),
      status: git(repo, '--no-optional-locks', 'status', '--porcelain'),
    };
  }

  function dirtyRepo(t) {
    const repo = repoWithBase(t);
    git(repo, 'branch', 'other');
    commit(repo, 'Add add()', {
      'src/add.js': ADD,
      // Writes into its working directory, which must not be the user's.
      'test/add.test.js': `import fs from 'node:fs';\nfs.writeFileSync('README.md', 'overwritten');\n${ADD_TEST}`,
    });
    commit(repo, 'Late test', { 'test/late.test.js': PASSING_TEST });
    write(repo, { 'src/add.js': `${ADD}// staged\n`, 'staged.txt': 'staged\n' });
    git(repo, 'add', '-A');
    write(repo, { 'src/add.js': `${ADD}// unstaged\n`, 'test/late.test.js': null, 'untracked.txt': 'untracked\n' });
    return repo;
  }

  test("the user's repository with uncommitted changes stays the same", (t) => {
    const repo = dirtyRepo(t);
    const before = snapshot(repo);
    const result = replay(t, repo, ['HEAD~2..HEAD']);
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stdout, /^Checked: 2, red-green: 1, not red-green: 1, skipped: 0$/m);
    assert.deepEqual(snapshot(repo), before);
  });

  test("the user's index stays the same when a git hook sets GIT_INDEX_FILE", (t) => {
    const repo = dirtyRepo(t);
    const before = snapshot(repo);
    const result = replay(t, repo, ['HEAD~2..HEAD'], { GIT_INDEX_FILE: path.join(repo, '.git/index') });
    assert.match(result.stdout, /^Checked: 2, red-green: 1, not red-green: 1, skipped: 0$/m);
    assert.deepEqual(snapshot(repo), before);
  });

  test('no temporary files remain after exit codes 0, 1 and 2', (t) => {
    const repo = repoWithBase(t);
    commit(repo, 'Add add()', { 'src/add.js': ADD, 'test/add.test.js': ADD_TEST });
    commit(repo, 'Late test', { 'test/late.test.js': PASSING_TEST });
    for (const [range, code] of [['HEAD~2..HEAD~1', 0], ['HEAD~1..HEAD', 1], ['nope..HEAD', 2], ['--all', 2]]) {
      const result = replay(t, repo, [range]);
      assert.equal(result.code, code, `${range}: ${result.stderr}`);
      assert.deepEqual(result.leftovers, [], range);
    }
  });

  for (const [name, config] of [
    ['with the default git config', ''],
    ['when the git config renames the default remote', '[clone]\n\tdefaultRemoteName = upstream\n'],
  ]) {
    test(`no clone has a git remote ${name}`, (t) => {
      const dir = tempDir(t);
      write(dir, { gitconfig: config });
      const log = path.join(dir, 'remotes');
      // Logs what it sees in every run, also in the ones on the parent's code.
      const logging = (module) => `import { test } from 'node:test';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const remotes = execFileSync('git', ['remote'], { encoding: 'utf8' }).trim();
fs.appendFileSync(${JSON.stringify(log)}, \`[\${remotes}]\\n\`);
test('loads', async () => { await import('../src/${module}.js'); });
`;
      const repo = emptyRepo(t);
      commit(repo, 'Start', { 'package.json': PACKAGE, 'src/one.js': '', 'test/one.test.js': logging('one') });
      commit(repo, 'Add two', { 'src/two.js': '', 'test/two.test.js': logging('two') });
      const result = replay(t, repo, ['HEAD'], { GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig') });
      assert.equal(result.code, 0, result.stdout + result.stderr);
      // Two commits, each on its own code and on its parent's.
      assert.equal(fs.readFileSync(log, 'utf8'), '[]\n'.repeat(4));
    });
  }

  async function waitFor(what, condition) {
    for (const end = Date.now() + 20_000; Date.now() < end; await sleep(50)) {
      if (condition()) return;
    }
    assert.fail(`timed out waiting for ${what}`);
  }

  function isAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    test(`${signal} kills the running test, cleans up and exits ${code}`, async (t) => {
      const repo = repoWithBase(t);
      const pidFile = path.join(tempDir(t), 'pid');
      commit(repo, 'Slow', {
        'test/slow.test.js': `import { test } from 'node:test';
import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(`${pidFile}.part`)}, String(process.pid));
fs.renameSync(${JSON.stringify(`${pidFile}.part`)}, ${JSON.stringify(pidFile)});
test('slow', () => new Promise((resolve) => setTimeout(resolve, 50_000)));
`,
      });
      const tmp = tempDir(t);
      const tool = spawn(process.execPath, [TOOL, 'HEAD~1..HEAD'], {
        cwd: repo,
        env: { ...ENV, TMPDIR: tmp },
        stdio: 'ignore',
      });
      let exit;
      tool.on('exit', (exitCode, exitSignal) => { exit = { code: exitCode, signal: exitSignal }; });
      t.after(() => tool.kill('SIGKILL'));

      await waitFor('the slow test to start', () => fs.existsSync(pidFile) || exit);
      assert.equal(exit, undefined, 'the tool exited before the signal');
      const slowPid = Number(fs.readFileSync(pidFile, 'utf8'));
      t.after(() => { if (isAlive(slowPid)) process.kill(slowPid, 'SIGKILL'); });

      tool.kill(signal);
      await waitFor('the tool to exit', () => exit);
      assert.deepEqual(exit, { code, signal: null });
      assert.deepEqual(fs.readdirSync(tmp), []);
      await waitFor('the slow test to die', () => !isAlive(slowPid));
    });
  }
});
