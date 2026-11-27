/**
 * Terminal styling. Colour is on only for a real terminal (or FORCE_COLOR), and off for NO_COLOR,
 * TERM=dumb, pipes and files, so logs, tests and CI output stay plain text.
 */

export function styler(stream, env = process.env) {
  const on = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== ''
    ? env.FORCE_COLOR !== '0'
    : Boolean(stream?.isTTY) && env.NO_COLOR === undefined && env.TERM !== 'dumb';
  const wrap = (open, close) => text => (on ? `\x1b[${open}m${text}\x1b[${close}m` : String(text));
  return {
    on,
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    magenta: wrap(35, 39),
    cyan: wrap(36, 39),
    badge: (text, colour) => (on ? `\x1b[38;5;16;48;5;${colour === 'green' ? 154 : colour === 'yellow' ? 214 : 250}m ${text} \x1b[0m` : text),
  };
}

export const plain = styler(null, { NO_COLOR: '1' });

/** One-line progress bar for batches, e.g. "▕██████░░░░▏  64/120". */
export function bar(done, total, width = 24) {
  const filled = total > 0 ? Math.round((done / total) * width) : 0;
  return `▕${'█'.repeat(filled)}${'░'.repeat(width - filled)}▏`;
}
