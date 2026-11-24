export function isIdentifier(input) {
  return typeof input === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(input);
}
