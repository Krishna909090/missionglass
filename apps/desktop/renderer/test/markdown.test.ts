import { describe, expect, it } from 'vitest';
import { plainText, readMarkdown } from '../src/markdown';

const spans = (line: string) => {
  const [block] = readMarkdown(line);
  return block && 'spans' in block ? block.spans : [];
};

describe('the signs that agents write', () => {
  it('reads what Claude Code answered in a real session', () => {
    const answer = [
      'Both tests pass now; the failures came from two bugs in `total` in [src/price.js](src/price.js#L3-L4).',
      '',
      '- **Quantity ignored:** the sum added `price` once instead of `price * count`.',
      '- **Discount off by one:** the check was `sum > 2000`.',
    ].join('\n');
    expect(readMarkdown(answer).map(({ kind }) => kind)).toEqual(['line', 'line', 'item', 'item']);
    expect(plainText(answer)).toBe(
      [
        'Both tests pass now; the failures came from two bugs in total in src/price.js.',
        '',
        '• Quantity ignored: the sum added price once instead of price * count.',
        '• Discount off by one: the check was sum > 2000.',
      ].join('\n'),
    );
  });

  it('reads code, bold text and links next to each other and inside each other', () => {
    expect(spans('Run `npm test` **now, with `x`**, see [`a.ts`](src/a.ts).')).toEqual([
      { text: 'Run ' },
      { text: 'npm test', code: true },
      { text: ' ' },
      { text: 'now, with ', bold: true },
      { text: 'x', code: true, bold: true },
      { text: ', see ' },
      { text: 'a.ts', code: true, address: 'src/a.ts' },
      { text: '.' },
    ]);
    expect(spans('``a ` b``')).toEqual([{ text: 'a ` b', code: true }]);
  });

  it('keeps lists, numbers, headings and blocks of code', () => {
    const text =
      '## What next ##\n1. First\n   - inside\n```ts\nconst a = "**b**";\n\n- c\n```\nDone';
    expect(readMarkdown(text)).toEqual([
      { kind: 'heading', spans: [{ text: 'What next' }] },
      { kind: 'item', mark: '1.', depth: 0, spans: [{ text: 'First' }] },
      { kind: 'item', mark: '•', depth: 1, spans: [{ text: 'inside' }] },
      { kind: 'code', text: 'const a = "**b**";\n\n- c' },
      { kind: 'line', spans: [{ text: 'Done' }] },
    ]);
  });

  it('shows the rest of a message that was cut inside a block of code', () => {
    expect(readMarkdown('Look:\n```\nnpm te').at(-1)).toEqual({ kind: 'code', text: 'npm te' });
  });

  it.each([
    'x**2 + y**2',
    '2 ** 3 ** 4',
    'f(*args, **kwargs) and **more',
    '__init__ and snake_case_name',
    'a * b * c',
    '#hashtag and C# and #12',
    '-5 degrees',
    'an ` alone',
    'a ![picture](a.png)',
    '<b>not HTML</b> &amp;',
  ])('leaves %s as it is', (text) => {
    expect(plainText(text)).toBe(text);
    expect(spans(text)).toEqual([{ text }]);
  });

  it('always says to which website a link leads', () => {
    expect(plainText('[your bank](https://example.com/x)')).toBe(
      'your bank (https://example.com/x)',
    );
    expect(plainText('[https://example.com](https://example.com)')).toBe('https://example.com');
    expect(plainText('[click](javascript:alert)')).toBe('click (javascript:alert)');
  });

  it('is quick with long messages that look like Markdown and are not', () => {
    const started = performance.now();
    for (const sign of ['`', '**a', '[a](', '- ', '```\n', '# '])
      readMarkdown(sign.repeat(20_000 / sign.length));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
