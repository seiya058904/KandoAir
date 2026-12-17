// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import {
  parseInlineMarkdown,
  parseMarkdown,
} from '../src/settings-renderer/utils/markdown';

describe('Lightweight Note markdown parser', () => {
  it('parses links including empty-href callback links and multiple links in one line', () => {
    expect(parseInlineMarkdown('Click [here]() to open.')).to.deep.equal([
      { type: 'text', text: 'Click ' },
      { type: 'link', label: 'here', href: '' },
      { type: 'text', text: ' to open.' },
    ]);

    expect(
      parseInlineMarkdown(
        'See [style](https://a.example) and [sound](https://b.example)!'
      )
    ).to.deep.equal([
      { type: 'text', text: 'See ' },
      { type: 'link', label: 'style', href: 'https://a.example' },
      { type: 'text', text: ' and ' },
      { type: 'link', label: 'sound', href: 'https://b.example' },
      { type: 'text', text: '!' },
    ]);
  });

  it('parses bold, italic (including CJK punctuation adjacency), and inline code without breaking snake_case', () => {
    expect(parseInlineMarkdown('例如 _Ctrl_、_Shift_ 或 _Alt_')).to.deep.equal([
      { type: 'text', text: '例如' },
      { type: 'text', text: ' ' },
      { type: 'em', text: 'Ctrl' },
      { type: 'text', text: '、' },
      { type: 'em', text: 'Shift' },
      { type: 'text', text: ' 或' },
      { type: 'text', text: ' ' },
      { type: 'em', text: 'Alt' },
    ]);

    expect(
      parseInlineMarkdown('Use **bold**, `code`, and keep foo_bar_baz literal.')
    ).to.deep.equal([
      { type: 'text', text: 'Use ' },
      { type: 'strong', text: 'bold' },
      { type: 'text', text: ', ' },
      { type: 'code', text: 'code' },
      { type: 'text', text: ', and keep foo_bar_baz literal.' },
    ]);
  });

  it('splits paragraphs and line breaks and keeps raw HTML as plain text', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\nline2\n\npara2');
    expect(blocks).to.deep.equal([
      [
        [{ type: 'text', text: '<script>alert(1)</script>' }],
        [{ type: 'text', text: 'line2' }],
      ],
      [[{ type: 'text', text: 'para2' }]],
    ]);
  });
});
