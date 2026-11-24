export function wordCounts(text) {
  const counts = {};
  for (const rawWord of text.split(/\s+/)) {
    const word = rawWord.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (!word) continue;
    counts[word] = (counts[word] ?? 0) + 1;
  }
  return counts;
}
