// Reciprocal rank fusion (Cormack, Clarke & Büttcher, 2009).
//
// Each list ranks the same kind of item (here: chunk ids) by a different method.
// An item's fused score is the sum over lists of 1 / (k + rank), rank being
// 1-based. It ignores the raw scores, which is the point: keyword scores and
// vector distances aren't on comparable scales, but ranks are.
// k = 60 is the value from the original paper and the usual default.

export interface Fused<T> {
  id: T;
  score: number;
  /** 1-based rank in each input list, or null if that list didn't have it. */
  ranks: (number | null)[];
}

export function reciprocalRankFusion<T extends number | string>(lists: T[][], k = 60): Fused<T>[] {
  const byId = new Map<T, Fused<T>>();
  lists.forEach((list, li) => {
    const seen = new Set<T>();
    list.forEach((id, i) => {
      if (seen.has(id)) return;
      seen.add(id);
      let entry = byId.get(id);
      if (!entry) {
        entry = { id, score: 0, ranks: lists.map(() => null) };
        byId.set(id, entry);
      }
      entry.ranks[li] = i + 1;
      entry.score += 1 / (k + i + 1);
    });
  });

  const bestRank = (f: Fused<T>) => Math.min(...f.ranks.map((r) => r ?? Infinity));
  return [...byId.values()].sort(
    (a, b) =>
      b.score - a.score ||
      bestRank(a) - bestRank(b) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
