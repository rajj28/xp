const TABLE = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) throw new RangeError('n must be an integer from 1 to 3999');
  let out = ''; for (const [v, s] of TABLE) while (n >= v) { out += s; n -= v; } return out;
}
export function fromRoman(s) {
  if (typeof s !== 'string') throw new TypeError('s must be a string');
  const up = s.toUpperCase();
  if (up === '' || !/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(up)) throw new SyntaxError(`not a standard roman numeral: ${s}`);
  let n = 0, i = 0; for (const [v, sym] of TABLE) while (up.startsWith(sym, i)) { n += v; i += sym.length; } return n;
}
