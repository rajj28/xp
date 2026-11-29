const UNITS = { d: 86400, h: 3600, m: 60, s: 1 };
export function parseDuration(input) {
  if (typeof input !== 'string') throw new TypeError('input must be a string');
  const text = input.trim().toLowerCase();
  if (text === '') throw new RangeError('empty duration');
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text));
  const re = /(\d+(?:\.\d+)?)([dhms])\s*/y;
  let total = 0, last = -1, pos = 0;
  while (pos < text.length) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) throw new RangeError(`invalid duration: ${input}`);
    const idx = 'dhms'.indexOf(m[2]);
    if (idx <= last) throw new RangeError('units out of order or repeated');
    last = idx; total += Number(m[1]) * UNITS[m[2]]; pos = re.lastIndex;
  }
  return Math.round(total);
}
