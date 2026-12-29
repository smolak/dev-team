import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/semver.js';

test('equal plain versions return 0', () => {
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
});

function assertOrder(a, b, expected) {
  assert.equal(compareVersions(a, b), expected, `${a} vs ${b}`);
}

test('major, minor and patch compare numerically, in that order', () => {
  assertOrder('1.0.0', '2.0.0', -1);
  assertOrder('2.0.0', '1.0.0', 1);
  assertOrder('2.1.0', '2.0.9', 1);
  assertOrder('2.0.9', '2.1.0', -1);
  assertOrder('1.2.3', '1.2.10', -1);
  assertOrder('1.2.10', '1.2.3', 1);
});

test('a pre-release is lower than its release', () => {
  assertOrder('1.0.0-alpha', '1.0.0', -1);
  assertOrder('1.0.0', '1.0.0-alpha', 1);
  assertOrder('1.0.1-alpha', '1.0.0', 1);
  assertOrder('1.0.0', '1.0.1-alpha', -1);
});

test('non-numeric identifiers compare in ASCII order, left to right', () => {
  assertOrder('1.0.0-alpha', '1.0.0-beta', -1);
  assertOrder('1.0.0-beta', '1.0.0-alpha', 1);
  assertOrder('1.0.0-Beta', '1.0.0-alpha', -1);
  assertOrder('1.0.0-beta2', '1.0.0-beta11', 1);
  assertOrder('1.0.0-a.b', '1.0.0-a.c', -1);
  assertOrder('1.0.0-a.z', '1.0.0-a-b.a', -1);
});

test('numeric identifiers compare numerically and are lower than non-numeric ones', () => {
  assertOrder('1.0.0-beta.2', '1.0.0-beta.11', -1);
  assertOrder('1.0.0-beta.11', '1.0.0-beta.2', 1);
  assertOrder('1.0.0-beta.2', '1.0.0-beta.2', 0);
  assertOrder('1.0.0-alpha.1', '1.0.0-alpha.beta', -1);
  assertOrder('1.0.0-999', '1.0.0-a', -1);
  assertOrder('1.0.0-1', '1.0.0--1', -1);
  assertOrder('1.0.0--1', '1.0.0-1', 1);
});

test('with an equal prefix, the shorter identifier list is lower', () => {
  assertOrder('1.0.0-alpha', '1.0.0-alpha.1', -1);
  assertOrder('1.0.0-alpha.1', '1.0.0-alpha', 1);
});

test('build metadata is accepted and ignored', () => {
  assertOrder('1.0.0+a', '1.0.0+b', 0);
  assertOrder('1.0.0+001', '1.0.0', 0);
  assertOrder('1.0.0-rc.1+x', '1.0.0-rc.1', 0);
  assertOrder('1.0.0+a-b', '1.0.0', 0);
  assertOrder('1.0.0+01.-', '1.0.0', 0);
});

test('numbers above MAX_SAFE_INTEGER compare exactly', () => {
  assertOrder('9007199254740992.0.0', '9007199254740993.0.0', -1);
  assertOrder('9007199254740993.0.0', '9007199254740992.0.0', 1);
  assertOrder('1.0.0-9007199254740993', '1.0.0-9007199254740992', 1);
  assertOrder('1.0.0-9007199254740992', '1.0.0-9007199254740993', -1);
  const huge = '9'.repeat(400);
  assertOrder(`1.${huge}8.0`, `1.${huge}9.0`, -1);
});

test('anything but a primitive string throws TypeError, in either position', () => {
  for (const value of [undefined, null, 1, {}, ['1.2.3'], new String('1.2.3')]) {
    assert.throws(() => compareVersions(value, '1.2.3'), TypeError);
    assert.throws(() => compareVersions('1.2.3', value), TypeError);
  }
  assert.throws(() => compareVersions(), TypeError);
});

test('invalid strings throw RangeError in either position, a checked first', () => {
  const invalid = [
    '', '1', '1.2', '1.2.3.4', 'v1.2.3', '01.2.3', '1.02.3', '1.2.03', '-1.2.3', '1.2.x',
    '1.2.3-', '1.2.3+', '1.2.3-a..b', '1.2.3-.a', '1.2.3-a.', '1.2.3-01', '1.2.3-a.00',
    '1.2.3-a_b', '1.2.3-é', '1.2.3+a+b', '1.2.3+a..b', ' 1.2.3', '1.2.3 ', '1.2.3\n', '١.2.3',
  ];
  for (const version of invalid) {
    const label = JSON.stringify(version);
    assert.throws(() => compareVersions(version, '1.2.3'), RangeError, `${label} as a`);
    assert.throws(() => compareVersions('1.2.3', version), RangeError, `${label} as b`);
    assert.throws(() => compareVersions(version, version), RangeError, `${label} as both`);
  }
  assert.throws(() => compareVersions('bad', 1), RangeError);
  assert.throws(() => compareVersions(1, 'bad'), TypeError);
  assert.throws(() => compareVersions('2.0.0', 'bad'), RangeError);
  for (const version of ['0.0.0', '1.0.0-0', '1.0.0-0a', '1.0.0-01a', '1.0.0--', '1.0.0-x-y.z', '1.0.0+01.-']) {
    assertOrder(version, version, 0);
  }
});
