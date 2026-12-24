import { useMemo } from 'react';
import { readMarkdown, websiteOf, type Span } from './markdown';

/** What an agent wrote. It is made of spans only, because it also appears inside buttons. */
export function Written({ text }: { text: string }) {
  const blocks = useMemo(() => readMarkdown(text), [text]);
  return (
    <span className="written">
      {blocks.map((block, i) =>
        block.kind === 'code' ? (
          <code key={i} data-block>
            {block.text}
          </code>
        ) : block.kind === 'item' ? (
          <span key={i} data-item style={{ marginLeft: `${block.depth * 1.3}em` }}>
            <span>{block.mark} </span>
            <span>
              <Spans spans={block.spans} />
            </span>
          </span>
        ) : (
          <span key={i} data-heading={block.kind === 'heading' || undefined}>
            <Spans spans={block.spans} />
          </span>
        ),
      )}
    </span>
  );
}

const Spans = ({ spans }: { spans: Span[] }) =>
  spans.map((span, i) => {
    const words = span.code ? <code>{span.text}</code> : span.text;
    const website = websiteOf(span);
    return (
      <span
        key={i}
        data-bold={span.bold}
        data-link={!!span.address || undefined}
        title={span.address}
      >
        {words}
        {website && ` (${website})`}
      </span>
    );
  });
