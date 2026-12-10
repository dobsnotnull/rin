import { describe, it, expect } from 'vitest';
import { toTelegramHtml, splitMarkdown } from '../src/render.js';

describe('toTelegramHtml', () => {
  it('handles emphasis, code, links and escaping', () => {
    expect(toTelegramHtml('**Bold** and *it* and `a<b>` & [site](https://x.com/a_b?q=1&r=2)'))
      .toBe('<b>Bold</b> and <i>it</i> and <code>a&lt;b&gt;</code> &amp; <a href="https://x.com/a_b?q=1&amp;r=2">site</a>');
  });
  it('leaves snake_case and maths alone', () => {
    expect(toTelegramHtml('use my_var_name and 2*3*4')).toBe('use my_var_name and 2*3*4');
  });
  it('renders code blocks without touching their content', () => {
    expect(toTelegramHtml('```python\nx = a**2 < 3\n```')).toBe('<pre><code class="language-python">x = a**2 &lt; 3</code></pre>');
  });
  it('turns headings, bullets, quotes and tables into what Telegram can show', () => {
    expect(toTelegramHtml('## Plan\n- one\n* two')).toBe('<b>Plan</b>\n• one\n• two');
    expect(toTelegramHtml('> quoted\n> more')).toBe('<blockquote>quoted\nmore</blockquote>');
    expect(toTelegramHtml('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('<pre>| a | b |\n|---|---|\n| 1 | 2 |</pre>');
  });
});

describe('splitMarkdown', () => {
  it('keeps short text whole', () => expect(splitMarkdown('hi')).toEqual(['hi']));
  it('splits on paragraphs under the limit', () => {
    const parts = splitMarkdown(Array.from({ length: 30 }, (_, i) => `Paragraph ${i} `.repeat(10)).join('\n\n'), 1000);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(1000);
  });
  it('closes and reopens a code fence that has to be split', () => {
    const code = '```js\n' + Array.from({ length: 200 }, (_, i) => `console.log(${i});`).join('\n') + '\n```';
    const parts = splitMarkdown(code, 1000);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.startsWith('```js')).toBe(true);
      expect(p.trimEnd().endsWith('```')).toBe(true);
    }
  });
  it('hard-wraps one enormous line', () => {
    const parts = splitMarkdown('x'.repeat(5000), 1000);
    expect(parts.join('')).toBe('x'.repeat(5000));
  });
});
