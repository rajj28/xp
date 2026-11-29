export function slugify(text, maxLength = 60) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  let s = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/['’]/g, '').replace(/&/g, ' and ');
  s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > maxLength) {
    const cut = s.lastIndexOf('-', maxLength);
    s = cut > 0 ? s.slice(0, cut) : s.slice(0, maxLength);
  }
  return s === '' ? 'n-a' : s;
}
