export function parseDuration(input) {
  const text = String(input);
  if (/^\d+$/.test(text)) return Number(text);
  const matches = text.match(/(\d+)([hms])/g) ?? [];
  return matches.reduce((total, part) => {
    const value = Number.parseInt(part.slice(0, -1), 10);
    const unit = part.at(-1);
    const multiplier = unit === 'h' ? 3600 : unit === 'm' ? 60 : 1;
    return total + value * multiplier;
  }, 0);
}
