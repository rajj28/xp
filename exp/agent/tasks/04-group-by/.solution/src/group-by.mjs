export function groupBy(items, key) {
  const groups = {};
  for (const item of items) {
    const groupKey = String(item[key]);
    (groups[groupKey] ??= []).push(item);
  }
  return groups;
}
