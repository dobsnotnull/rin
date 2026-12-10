/**
 * The model writes Markdown; Telegram understands a small HTML subset. This converts one to the other
 * and splits long answers into messages under Telegram's 4096-character limit.
 */

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');

export function toTelegramHtml(md: string): string {
  const stash: string[] = [];
  const keep = (html: string) => `\u0000${stash.push(html) - 1}\u0000`;

  // 1. Fenced code blocks and Markdown tables become <pre> blocks, untouched by the rest.
  let s = md.replace(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, lang: string, code: string) =>
    keep(`<pre><code${lang ? ` class="language-${escapeAttr(lang)}"` : ''}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`));
  s = s.replace(/(?:^\|.*\|[ \t]*(?:\n|$)){2,}/gm, (table) => keep(`<pre>${escapeHtml(table.replace(/\n$/, ''))}</pre>`) + '\n');

  // 2. Inline code.
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${escapeHtml(code)}</code>`));

  // 3. Links, before escaping so the URL stays intact.
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, url: string) => keep(`<a href="${escapeAttr(url)}">${escapeHtml(text)}</a>`));

  s = escapeHtml(s);

  // 4. Block-level: headings, quotes, bullets, rules.
  s = s.replace(/^#{1,6}\s+(.+?)\s*#*$/gm, '<b>$1</b>');
  s = s.replace(/(?:^&gt; ?.*(?:\n|$))+/gm, (block) => `<blockquote>${block.replace(/^&gt; ?/gm, '').replace(/\n$/, '')}</blockquote>\n`);
  s = s.replace(/^(\s*)[-*+]\s+/gm, '$1• ');
  s = s.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '──────────');

  // 5. Inline emphasis.
  s = s.replace(/\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*/g, '<b>$1</b>');
  s = s.replace(/__(?=\S)([\s\S]+?)(?<=\S)__/g, '<b>$1</b>');
  s = s.replace(/~~(?=\S)([\s\S]+?)(?<=\S)~~/g, '<s>$1</s>');
  s = s.replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1<i>$2</i>');
  s = s.replace(/(^|[^\w])_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g, '$1<i>$2</i>');
  s = s.replace(/\|\|(?=\S)(.+?)(?<=\S)\|\|/g, '<tg-spoiler>$1</tg-spoiler>');

  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => stash[Number(i)]!).replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Split Markdown into pieces of at most `max` characters, preferring paragraph breaks and never
 * cutting a code block without closing and reopening its fence. `max` leaves room for HTML tags.
 */
export function splitMarkdown(md: string, max = 3500): string[] {
  const out: string[] = [];
  let cur = '';
  let fence: string | null = null; // the opening fence line we're inside, if any

  const flush = () => {
    if (!cur.trim()) { cur = ''; return; }
    out.push(fence ? `${cur.replace(/\n$/, '')}\n\`\`\`` : cur.replace(/\n+$/, ''));
    cur = fence ? `${fence}\n` : '';
  };

  for (const rawLine of md.split('\n')) {
    let line = rawLine;
    // a single huge line: hard-wrap it
    while (line.length > max - 10) {
      if (cur.length) flush();
      cur += line.slice(0, max - 10) + '\n';
      flush();
      line = line.slice(max - 10);
    }
    const isFence = /^\s*```/.test(line);
    const atBreak = !fence && line.trim() === '';
    if (cur.length + line.length + 1 > max || (atBreak && cur.length > max * 0.8)) flush();
    cur += line + '\n';
    if (isFence) fence = fence ? null : line.trim();
  }
  if (cur.trim()) out.push(cur.replace(/\n+$/, ''));
  return out.length ? out : [''];
}
