// Renders a parsed reply with React elements. Every string becomes a text node, so nothing here can inject markup.

import { useMemo, useRef } from 'react';
import { parseMarkdownIncremental, type Block, type Inline, type MarkdownCache } from '../domain/markdown';

function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.kind) {
          case 'text':
            return <span key={i}>{n.text}</span>;
          case 'code':
            return <code key={i} className="assistant-code-inline">{n.text}</code>;
          case 'strong':
            return <strong key={i}><Inlines nodes={n.children} /></strong>;
          case 'em':
            return <em key={i}><Inlines nodes={n.children} /></em>;
          case 'link':
            return (
              <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
                <Inlines nodes={n.children} />
              </a>
            );
          case 'break':
            return <br key={i} />;
        }
      })}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'paragraph':
      return <p><Inlines nodes={block.children} /></p>;
    case 'heading': {
      // Headings start at h3 so a reply never outranks the page's own headings.
      const Tag = (`h${Math.min(6, block.level + 2)}` as 'h3' | 'h4' | 'h5' | 'h6');
      return <Tag><Inlines nodes={block.children} /></Tag>;
    }
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag>
          {block.items.map((item, i) => (
            <li key={i}><Inlines nodes={item} /></li>
          ))}
        </Tag>
      );
    }
    case 'code':
      return (
        <pre className="assistant-code" data-lang={block.lang || undefined}>
          <code>{block.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote>
          {block.children.map((b, i) => <BlockView key={i} block={b} />)}
        </blockquote>
      );
    case 'rule':
      return <hr />;
  }
}

/**
 * Renders a reply. While it streams, finished blocks come from the cache and only the open block is parsed again, so a
 * long reply costs little per token.
 */
export function Markdown({ source }: { source: string }) {
  const cache = useRef<MarkdownCache | undefined>(undefined);
  const blocks = useMemo(() => {
    const r = parseMarkdownIncremental(source, cache.current);
    cache.current = r.cache;
    return r.blocks;
  }, [source]);
  return <div className="assistant-md">{blocks.map((b, i) => <BlockView key={i} block={b} />)}</div>;
}
