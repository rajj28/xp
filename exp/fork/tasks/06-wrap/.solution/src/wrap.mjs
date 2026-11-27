export function wrap(text, width) {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('width must be an integer >= 1');
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  return text.split('\n').map((line) => wrapLine(line, width)).join('\n');
}
function wrapLine(line, width) {
  const words = line.split(/ +/).filter(Boolean).flatMap((w) => {
    const parts = []; for (let i = 0; i < w.length; i += width) parts.push(w.slice(i, i + width)); return parts;
  });
  const lines = []; let cur = '';
  for (const w of words) {
    if (cur === '') cur = w;
    else if (cur.length + 1 + w.length <= width) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  lines.push(cur);
  return lines.join('\n');
}
