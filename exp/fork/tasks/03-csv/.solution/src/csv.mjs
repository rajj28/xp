export function parseCsvLine(line) {
  if (typeof line !== 'string') throw new TypeError('line must be a string');
  const out = []; let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let v = ''; i++;
      for (;;) {
        if (i >= line.length) throw new SyntaxError('unterminated quoted field');
        if (line[i] === '"') { if (line[i + 1] === '"') { v += '"'; i += 2; continue; } i++; break; }
        v += line[i++];
      }
      while (line[i] === ' ') i++;
      if (i < line.length && line[i] !== ',') throw new SyntaxError('unexpected character after closing quote');
      out.push(v);
    } else {
      let j = line.indexOf(',', i); if (j === -1) j = line.length;
      out.push(line.slice(i, j)); i = j;
    }
    if (i >= line.length) return out;
    i++;
    if (i === line.length) { out.push(''); return out; }
  }
}
