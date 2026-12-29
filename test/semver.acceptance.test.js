import { test } from "node:test";
import assert from "node:assert/strict";
import * as semver from "../src/semver.js";

const { compareVersions } = semver;

// assert/strict compares with Object.is, so a result of -0 fails against 0.
const COMPARISONS = [
  // a, b, compare(a, b), compare(b, a)
  ["1.2.3", "1.2.3", 0, 0],
  ["1.0.0", "2.0.0", -1, 1],
  ["2.1.0", "2.0.9", 1, -1],
  ["1.2.3", "1.2.10", -1, 1],
  ["1.0.0-alpha", "1.0.0", -1, 1],
  ["1.0.1-alpha", "1.0.0", 1, -1],
  ["1.0.0-beta.2", "1.0.0-beta.11", -1, 1],
  ["1.0.0-beta.2", "1.0.0-beta.2", 0, 0],
  ["1.0.0-alpha", "1.0.0-alpha.1", -1, 1],
  ["1.0.0-alpha.1", "1.0.0-alpha.beta", -1, 1],
  ["1.0.0-999", "1.0.0-a", -1, 1],
  ["1.0.0-1", "1.0.0--1", -1, 1],
  ["1.0.0-beta2", "1.0.0-beta11", 1, -1],
  ["1.0.0-Beta", "1.0.0-alpha", -1, 1],
  ["1.0.0+a", "1.0.0+b", 0, 0],
  ["1.0.0+001", "1.0.0", 0, 0],
  ["1.0.0-rc.1+x", "1.0.0-rc.1", 0, 0],
  ["1.0.0+a-b", "1.0.0", 0, 0],
  ["9007199254740992.0.0", "9007199254740993.0.0", -1, 1],
  ["1.0.0-9007199254740993", "1.0.0-9007199254740992", 1, -1],
];

const CHAIN = [
  "1.0.0-alpha",
  "1.0.0-alpha.1",
  "1.0.0-alpha.beta",
  "1.0.0-beta",
  "1.0.0-beta.2",
  "1.0.0-beta.11",
  "1.0.0-rc.1",
  "1.0.0",
];

const VALID = [
  "0.0.0",
  "1.0.0-0",
  "1.0.0-0a",
  "1.0.0-01a",
  "1.0.0--",
  "1.0.0-x-y.z",
  "1.0.0+01.-",
];

const INVALID = [
  "",
  "1",
  "1.2",
  "1.2.3.4",
  "v1.2.3",
  "01.2.3",
  "1.02.3",
  "1.2.03",
  "-1.2.3",
  "1.2.x",
  "1.2.3-",
  "1.2.3+",
  "1.2.3-a..b",
  "1.2.3-.a",
  "1.2.3-a.",
  "1.2.3-01",
  "1.2.3-a.00",
  "1.2.3-a_b",
  "1.2.3-\u00e9",
  "1.2.3+a+b",
  "1.2.3+a..b",
  " 1.2.3",
  "1.2.3 ",
  "1.2.3\n",
  "\u0661.2.3",
];

const NON_STRINGS = [
  ["undefined", undefined],
  ["null", null],
  ["the number 1", 1],
  ["a plain object", {}],
  ["an array holding a version", ["1.2.3"]],
  ["a String object", new String("1.2.3")],
];

test("the module exports compareVersions and nothing else", () => {
  assert.deepEqual(Object.keys(semver), ["compareVersions"]);
  assert.equal(typeof compareVersions, "function");
});

for (const [a, b, expected, swapped] of COMPARISONS) {
  test(`${a} against ${b} gives ${expected}, swapped gives ${swapped}`, () => {
    assert.equal(compareVersions(a, b), expected);
    assert.equal(compareVersions(b, a), swapped);
  });
}

test("every earlier version in the precedence chain is lower than every later one", () => {
  for (let i = 0; i < CHAIN.length; i++) {
    for (let j = i + 1; j < CHAIN.length; j++) {
      assert.equal(compareVersions(CHAIN[i], CHAIN[j]), -1, `${CHAIN[i]} < ${CHAIN[j]}`);
      assert.equal(compareVersions(CHAIN[j], CHAIN[i]), 1, `${CHAIN[j]} > ${CHAIN[i]}`);
    }
  }
});

test("works as a sort comparator", () => {
  const shuffled = [
    "1.0.0-rc.1",
    "1.0.0-alpha.beta",
    "1.0.0",
    "1.0.0-beta.11",
    "1.0.0-alpha",
    "1.0.0-beta.2",
    "1.0.0-alpha.1",
    "1.0.0-beta",
  ];
  assert.deepEqual(shuffled.sort(compareVersions), CHAIN);
});

for (const version of VALID) {
  test(`accepts ${version} and finds it equal to itself`, () => {
    assert.equal(compareVersions(version, version), 0);
  });
}

for (const version of INVALID) {
  test(`rejects the string ${JSON.stringify(version)} with a RangeError in either position`, () => {
    assert.throws(() => compareVersions(version, "1.2.3"), RangeError, "as a");
    assert.throws(() => compareVersions("1.2.3", version), RangeError, "as b");
    assert.throws(() => compareVersions(version, version), RangeError, "as both");
  });
}

for (const [label, value] of NON_STRINGS) {
  test(`rejects ${label} with a TypeError in either position`, () => {
    assert.throws(() => compareVersions(value, "1.2.3"), TypeError, "as a");
    assert.throws(() => compareVersions("1.2.3", value), TypeError, "as b");
    assert.throws(() => compareVersions(value, value), TypeError, "as both");
  });
}

test("rejects missing arguments with a TypeError", () => {
  assert.throws(() => compareVersions(), TypeError);
  assert.throws(() => compareVersions("1.2.3"), TypeError);
});

test("reports the problem with a before the problem with b", () => {
  assert.throws(() => compareVersions("bad", 1), RangeError);
  assert.throws(() => compareVersions(1, "bad"), TypeError);
});

test("validates b even when the core of a would already decide", () => {
  assert.throws(() => compareVersions("2.0.0", "bad"), RangeError);
});
