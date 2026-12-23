// File matching for quick open and @ mentions: letters in order, better when they start words or fill the name.

export function fuzzyScore(query: string, path: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const p = path.toLowerCase();
  const nameStart = p.lastIndexOf('/') + 1;
  const name = p.slice(nameStart);
  if (name === q) return 1000;
  if (name.startsWith(q)) return 800 - name.length;
  if (name.includes(q)) return 600 - name.length;
  if (p.includes(q)) return 400 - p.length / 10;
  let score = 0;
  let at = -1;
  for (const ch of q) {
    const next = p.indexOf(ch, at + 1);
    if (next < 0) return null;
    const boundary = next === 0 || /[/._\- ]/.test(p[next - 1]!) || (path[next]! !== p[next]! && path[next - 1]! === p[next - 1]!);
    score += (next === at + 1 ? 8 : 0) + (boundary ? 6 : 0) + (next >= nameStart ? 3 : 0) - Math.min(6, (next - at) / 4);
    at = next;
  }
  return score - path.length / 40;
}

export function fuzzyFind<T>(query: string, items: readonly T[], text: (item: T) => string, limit: number): T[] {
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const score = fuzzyScore(query, text(item));
    if (score !== null) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.item);
}
