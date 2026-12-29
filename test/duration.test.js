import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as duration from '../src/duration.js';

const { parseDuration, formatDuration } = duration;
const MAX = Number.MAX_SAFE_INTEGER;

const show = (value) => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (Object.is(value, -0)) return '-0';
  if (value !== null && typeof value === 'object') return `${value.constructor.name} object`;
  return String(value);
};

test('module exports exactly parseDuration and formatDuration', () => {
  assert.deepEqual(Object.keys(duration).sort(), ['formatDuration', 'parseDuration']);
  assert.equal(typeof parseDuration, 'function');
  assert.equal(typeof formatDuration, 'function');
});

const parsed = [
  ['1h30m', 5400000],
  ['90m', 5400000],
  ['1d2h3m4s5ms', 93784005],
  ['1d', 86400000],
  ['1h', 3600000],
  ['1m', 60000],
  ['1s', 1000],
  ['1ms', 1],
  ['5m', 300000],
  ['5ms', 5],
  ['1m5ms', 60005],
  ['1d5ms', 86400005],
  ['01h', 3600000],
  ['0s', 0],
  ['0d0h0m0s0ms', 0],
  ['9007199254740991ms', MAX],
  ['104249991d8h59m991ms', MAX],
];
for (const [text, ms] of parsed) {
  test(`parseDuration(${show(text)}) returns ${ms}`, () => {
    assert.equal(parseDuration(text), ms);
  });
}

for (const value of [undefined, null, 5, 5n, true, {}, ['1h'], new String('1h')]) {
  test(`parseDuration throws TypeError for ${typeof value} ${show(value)}`, () => {
    assert.throws(() => parseDuration(value), TypeError);
  });
}

const malformed = [
  '', ' ', 'abc', '10', 'h', '1h30', '1x', '1H', '-1h', '+1h', '1.5h',
  '1h 30m', ' 1h', '1h ', '1h\n', '1 h', '30m1h', '5ms1s', '1h1h', '1ms1ms',
  '1h30m!', '1e3ms', '\u0661h',
];
for (const text of malformed) {
  test(`parseDuration throws RangeError for malformed ${show(text)}`, () => {
    assert.throws(() => parseDuration(text), RangeError);
  });
}

const tooLarge = [
  '9007199254740992ms',
  '999999999999d',
  '1s9007199254740991ms', // each component is safe, the total is not
  '104249991d8h59m992ms', // MAX_SAFE_INTEGER + 1
  `${'9'.repeat(400)}ms`,
];
for (const text of tooLarge) {
  test(`parseDuration throws RangeError for oversized ${show(text.slice(0, 30))}`, () => {
    assert.throws(() => parseDuration(text), RangeError);
  });
}

const formatted = [
  [5400000, '1h30m'],
  [93784005, '1d2h3m4s5ms'],
  [86400000, '1d'],
  [3600000, '1h'],
  [60000, '1m'],
  [60005, '1m5ms'],
  [1000, '1s'],
  [999, '999ms'],
  [0, '0ms'],
  [-0, '0ms'],
  [864000000, '10d'],
  [MAX, '104249991d8h59m991ms'],
];
for (const [ms, text] of formatted) {
  test(`formatDuration(${show(ms)}) returns ${show(text)}`, () => {
    assert.equal(formatDuration(ms), text);
  });
}

for (const value of ['5', null, undefined, 5n, true, {}, new Number(5)]) {
  test(`formatDuration throws TypeError for ${typeof value} ${show(value)}`, () => {
    assert.throws(() => formatDuration(value), TypeError);
  });
}

for (const value of [-1, 1.5, NaN, Infinity, -Infinity, 9007199254740992]) {
  test(`formatDuration throws RangeError for ${show(value)}`, () => {
    assert.throws(() => formatDuration(value), RangeError);
  });
}

const roundTrip = [
  0, 1, 999, 1000, 59999, 60000, 3599999, 3600000, 86399999, 86400000, 93784005, MAX,
];
for (const ms of roundTrip) {
  test(`round trip preserves ${ms}`, () => {
    assert.equal(parseDuration(formatDuration(ms)), ms);
  });
}

test('formatDuration normalises a parsed "90m" to "1h30m"', () => {
  assert.equal(formatDuration(parseDuration('90m')), '1h30m');
});
