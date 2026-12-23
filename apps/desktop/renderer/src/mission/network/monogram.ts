/** Two characters per agent, different for every agent, so "Researcher" and "Reviewer" differ. */
export function monograms(agents: readonly { id: string; name: string }[]): Map<string, string> {
  const taken = new Set<string>();
  const result = new Map<string, string>();
  for (const { id, name } of agents) {
    const found = candidates(name).find((c) => !taken.has(c)) ?? String(result.size + 1);
    taken.add(found);
    result.set(id, found);
  }
  return result;
}

function* pairs(name: string): Generator<string> {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = [...(words[0] ?? '')];
  if (first.length === 0) return;
  const initial = first[0]!.toUpperCase();
  const number = name.match(/(\d{1,2})\D*$/)?.[1];
  if (number && !/^\d/.test(name)) yield initial + number;
  if (words.length > 1) yield initial + [...words[1]!][0]!.toUpperCase();
  for (const letter of first.slice(1)) yield initial + letter.toLowerCase();
}
const candidates = (name: string) => [...pairs(name)];
