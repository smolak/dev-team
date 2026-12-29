const UNITS = [
  ['d', 86_400_000],
  ['h', 3_600_000],
  ['m', 60_000],
  ['s', 1_000],
  ['ms', 1],
];

const PATTERN = /^(?:([0-9]+)d)?(?:([0-9]+)h)?(?:([0-9]+)m)?(?:([0-9]+)s)?(?:([0-9]+)ms)?$/;

/** Parses a duration such as "1h30m" into milliseconds. */
export function parseDuration(text) {
  if (typeof text !== 'string') {
    throw new TypeError('duration must be a string');
  }
  const match = PATTERN.exec(text);
  if (text === '' || match === null) {
    throw new RangeError(`invalid duration: ${JSON.stringify(text)}`);
  }
  // Rounding cannot bring a total above MAX_SAFE_INTEGER back into range,
  // so checking the final sum is enough.
  const total = UNITS.reduce((sum, [, size], i) => sum + Number(match[i + 1] ?? 0) * size, 0);
  if (total > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('duration is too large');
  }
  return total;
}

/** Formats milliseconds as a canonical duration such as "1h30m". */
export function formatDuration(ms) {
  if (typeof ms !== 'number') {
    throw new TypeError('milliseconds must be a number');
  }
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new RangeError(`invalid milliseconds: ${ms}`);
  }
  let rest = ms;
  let text = '';
  for (const [unit, size] of UNITS) {
    const count = Math.floor(rest / size);
    rest %= size;
    if (count > 0) text += `${count}${unit}`;
  }
  return text || '0ms';
}
