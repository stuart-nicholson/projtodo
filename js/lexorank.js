// Fractional indexing (LexoRank-style) for O(1) drag-and-drop & keyboard reordering

export function initialRanks(count) {
  const ranks = [];
  for (let i = 0; i < count; i++) {
    ranks.push((i + 1) * 1000);
  }
  return ranks;
}

export function rankBetween(prevRank, nextRank) {
  const hasPrev = typeof prevRank === 'number' && Number.isFinite(prevRank);
  const hasNext = typeof nextRank === 'number' && Number.isFinite(nextRank);

  if (!hasPrev && !hasNext) return 1000;
  if (!hasPrev) return nextRank - 1000;
  if (!hasNext) return prevRank + 1000;

  const mid = (prevRank + nextRank) / 2;
  if (mid === prevRank || mid === nextRank) {
    // Extremely dense fallback; caller can rebalance if ever needed
    return prevRank + 1e-6;
  }
  return mid;
}

export function rebalanceRanks(items) {
  const sorted = [...items].sort((a, b) => (a.lexorank ?? 0) - (b.lexorank ?? 0));
  sorted.forEach((item, i) => {
    item.lexorank = (i + 1) * 1000;
  });
}
