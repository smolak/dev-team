// Semver 2.0.0 grammar; build metadata is checked but not captured.
const NUMBER = '(?:0|[1-9][0-9]*)';
const PRERELEASE_ID = `(?:${NUMBER}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`;
const BUILD_ID = '[0-9A-Za-z-]+';
const VERSION = new RegExp(
  `^(${NUMBER})\\.(${NUMBER})\\.(${NUMBER})` +
    `(?:-(${PRERELEASE_ID}(?:\\.${PRERELEASE_ID})*))?` +
    `(?:\\+${BUILD_ID}(?:\\.${BUILD_ID})*)?$`,
);

function parse(version) {
  if (typeof version !== 'string') {
    throw new TypeError('version must be a string');
  }
  const match = VERSION.exec(version);
  if (match === null) {
    throw new RangeError(`invalid semver version: ${JSON.stringify(version)}`);
  }
  const [, major, minor, patch, prerelease] = match;
  return { core: [major, minor, patch], prerelease };
}

function compare(x, y) {
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

// Digit strings without leading zeros: exact at any length, unlike Number.
function compareNumeric(x, y) {
  return compare(x.length, y.length) || compare(x, y);
}

function compareIdentifiers(x, y) {
  const xIsNumeric = /^[0-9]+$/.test(x);
  const yIsNumeric = /^[0-9]+$/.test(y);
  if (xIsNumeric && yIsNumeric) return compareNumeric(x, y);
  if (xIsNumeric) return -1;
  if (yIsNumeric) return 1;
  return compare(x, y);
}

function comparePrerelease(x, y) {
  if (x === y) return 0;
  if (x === undefined) return 1;
  if (y === undefined) return -1;
  const left = x.split('.');
  const right = y.split('.');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = compareIdentifiers(left[i], right[i]);
    if (order !== 0) return order;
  }
  return compare(left.length, right.length);
}

export function compareVersions(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    const order = compareNumeric(left.core[i], right.core[i]);
    if (order !== 0) return order;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}
