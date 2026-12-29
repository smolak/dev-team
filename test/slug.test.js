import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as slugModule from '../src/slug.js';

const { slugify } = slugModule;

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Worked examples from the contract: [behaviour, input, expected slug].
const EXAMPLES = [
  ['transliterates Polish letters in a title', 'Zażółć gęślą jaźń', 'zazolc-gesla-jazn'],
  ['transliterates every uppercase Polish letter', 'ĄĆĘŁŃÓŚŹŻ', 'acelnoszz'],
  ['transliterates every lowercase Polish letter', 'ąćęłńóśźż', 'acelnoszz'],
  ['lowercases and drops punctuation', 'Hello, World!', 'hello-world'],
  ['collapses separator runs and trims the ends', '  --Foo   bar__baz--  ', 'foo-bar-baz'],
  ['keeps digits', 'Top 10 porad 2026', 'top-10-porad-2026'],
  ['treats an apostrophe as a separator', "Don't stop", 'don-t-stop'],
  ['strips diacritics from non-Polish letters', 'Crème brûlée', 'creme-brulee'],
  ['treats a letter that does not reduce to a-z as a separator', 'Straße', 'stra-e'],
  ['leaves an existing slug unchanged', 'zazolc-gesla-jazn', 'zazolc-gesla-jazn'],
];

const EMPTY_EXAMPLES = [
  ['an empty string', ''],
  ['only whitespace', '   '],
  ['only punctuation', '!!!'],
  ['only Cyrillic letters', 'Привет'],
];

for (const [behaviour, input, expected] of EXAMPLES) {
  test(`slugify ${behaviour}`, () => {
    assert.equal(slugify(input), expected);
  });
}

test('slugify gives the same slug for decomposed (NFD) input', () => {
  const decomposed = 'Zażółć gęślą jaźń'.normalize('NFD');
  assert.notEqual(decomposed, 'Zażółć gęślą jaźń'.normalize('NFC'));
  assert.equal(slugify(decomposed), 'zazolc-gesla-jazn');
});

for (const [description, input] of EMPTY_EXAMPLES) {
  test(`slugify returns an empty string for ${description}`, () => {
    assert.equal(slugify(input), '');
  });
}

test('slugify output for a non-empty result matches the slug pattern', () => {
  for (const [, input] of EXAMPLES) {
    assert.match(slugify(input), SLUG_PATTERN);
  }
});

test('slugify returns its own output unchanged', () => {
  for (const input of [...EXAMPLES, ...EMPTY_EXAMPLES].map((example) => example[1])) {
    const slug = slugify(input);
    assert.equal(slugify(slug), slug);
  }
});

const TYPE_ERROR = {
  name: 'TypeError',
  message: 'slugify: text must be a string',
};

const NON_STRINGS = [
  ['undefined', undefined],
  ['null', null],
  ['a number', 123],
  ['an array holding a string', ['a']],
  ['a plain object', {}],
];

for (const [description, input] of NON_STRINGS) {
  test(`slugify throws a TypeError for ${description}`, () => {
    assert.throws(() => slugify(input), TYPE_ERROR);
  });
}

test('slugify throws a TypeError when called with no argument', () => {
  assert.throws(() => slugify(), TYPE_ERROR);
});

test('the module exports slugify and nothing else', () => {
  assert.deepEqual(Object.keys(slugModule), ['slugify']);
});
