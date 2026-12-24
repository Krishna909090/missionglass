/**
 * Agents often write Markdown. This reads the few signs that are common in messages and leaves the
 * rest as it was written. Nothing here is turned into HTML, and no link can be opened.
 */
export interface Span {
  text: string;
  bold?: true;
  code?: true;
  /** Where a link leads. */
  address?: string;
}
export type Block =
  | { kind: 'line' | 'heading'; spans: Span[] }
  | { kind: 'item'; mark: string; depth: number; spans: Span[] }
  | { kind: 'code'; text: string };

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^#{1,6}\s+(.+?)\s*#*$/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
// Code first, because signs inside it mean nothing. "x**2 + y**2" and "2 ** 3" are not bold.
const INLINE =
  /(`+)(?!`)(.+?)(?<!`)\1(?!`)|(?<![\w*])\*\*(?=[^\s*])(.+?)(?<=[^\s*])\*\*(?![\w*])|(?<!!)\[([^[\]\n]+)\]\(([^()\s]+)\)/g;

export function readMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      const ends = (other: string) => other.trim().startsWith(fence) && !/[^`~\s]/.test(other);
      const end = lines.findIndex((other, at) => at > i && ends(other));
      // A long message can be cut in the middle of the code.
      const code = lines.slice(i + 1, end < 0 ? undefined : end);
      blocks.push({ kind: 'code', text: code.join('\n') });
      i = end < 0 ? lines.length : end;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', spans: readSpans(heading[1]!) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const [, before, sign, rest] = item;
      const depth = Math.min(4, Math.floor(before!.replaceAll('\t', '  ').length / 2));
      const mark = /\d/.test(sign!) ? sign! : '•';
      blocks.push({ kind: 'item', mark, depth, spans: readSpans(rest!) });
      continue;
    }
    blocks.push({ kind: 'line', spans: readSpans(line) });
  }
  return blocks;
}

function readSpans(line: string): Span[] {
  const spans: Span[] = [];
  let at = 0;
  for (const found of line.matchAll(INLINE)) {
    const [all, , code, bold, words, address] = found;
    if (found.index > at) spans.push({ text: line.slice(at, found.index) });
    at = found.index + all.length;
    if (code !== undefined) spans.push({ text: code, code: true });
    else if (bold !== undefined)
      spans.push(...readSpans(bold).map((span) => ({ ...span, bold: true as const })));
    else spans.push(...readSpans(words!).map((span) => ({ ...span, address: address! })));
  }
  if (at < line.length) spans.push({ text: line.slice(at) });
  return spans;
}

/** A website is always named, so that a link cannot pretend to lead somewhere else. */
export const websiteOf = ({ text, address }: Span): string | null =>
  address && /^[a-z][a-z\d+.-]*:/i.test(address) && address !== text ? address : null;

const spansText = (spans: Span[]) =>
  spans.map((span) => span.text + (websiteOf(span) ? ` (${span.address})` : '')).join('');

/** The same text without the signs, for places that have room for a line or two. */
export const plainText = (text: string): string =>
  readMarkdown(text)
    .map((block) => {
      if (block.kind === 'code') return block.text;
      if (block.kind !== 'item') return spansText(block.spans);
      return `${'  '.repeat(block.depth)}${block.mark} ${spansText(block.spans)}`;
    })
    .join('\n');
