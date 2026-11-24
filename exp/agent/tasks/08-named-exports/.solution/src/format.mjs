export function formatLabel(name) {
  return name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function formatList(items) {
  return items.map(formatLabel).join(', ');
}
