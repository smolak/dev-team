export function slugify(text) {
  if (typeof text !== 'string') {
    throw new TypeError('slugify: text must be a string');
  }
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l') // ł has no NFD decomposition
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
