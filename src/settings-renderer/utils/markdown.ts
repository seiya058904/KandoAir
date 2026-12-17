// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

/** Inline Markdown AST node supported by Note components. */
export type MarkdownInlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; href: string };

const INLINE_TOKEN_RE =
  /\[([^\]]+)\]\(([^)]*)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|(^|[^\w])_([^_]+)_(?=[^\w]|$)|`([^`]+)`/g;

/**
 * Parses a single line of inline Markdown (links, bold, italic, inline code) into a flat
 * list of safe structured nodes without any raw HTML interpolation.
 */
export function parseInlineMarkdown(line: string): MarkdownInlineNode[] {
  const nodes: MarkdownInlineNode[] = [];
  let lastIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match = INLINE_TOKEN_RE.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', text: line.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      nodes.push({ type: 'link', label: match[1], href: match[2] ?? '' });
    } else if (match[3] !== undefined) {
      nodes.push({ type: 'strong', text: match[3] });
    } else if (match[4] !== undefined) {
      nodes.push({ type: 'strong', text: match[4] });
    } else if (match[5] !== undefined) {
      nodes.push({ type: 'em', text: match[5] });
    } else if (match[7] !== undefined) {
      if (match[6]) {
        nodes.push({ type: 'text', text: match[6] });
      }
      nodes.push({ type: 'em', text: match[7] });
    } else if (match[8] !== undefined) {
      nodes.push({ type: 'code', text: match[8] });
    }

    lastIndex = INLINE_TOKEN_RE.lastIndex;
    match = INLINE_TOKEN_RE.exec(line);
  }

  if (lastIndex < line.length) {
    nodes.push({ type: 'text', text: line.slice(lastIndex) });
  }

  return nodes;
}

/** Splits a Markdown string into paragraphs, each containing lines of inline nodes. */
export function parseMarkdown(source: string): MarkdownInlineNode[][][] {
  if (!source) {
    return [];
  }

  return source
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.split(/\r?\n/).map(parseInlineMarkdown));
}
