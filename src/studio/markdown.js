/**
 * Lightweight zero-dependency Markdown to Webflow RichText HTML converter.
 * Supports headings, paragraphs, bold/italic/inline code, links, images,
 * blockquotes, ordered/unordered lists, fenced code blocks, and math blocks.
 */

function escapeHtmlText(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatInline(text) {
  // Preserve inline code spans and inline math before formatting
  const tokens = [];
  let work = String(text).replace(/`([^`]+)`/g, (_, code) => {
    const idx = tokens.length;
    tokens.push(`<code>${escapeHtmlText(code)}</code>`);
    return `\u0000TOK${idx}\u0000`;
  });

  work = work.replace(/\$\$([^$]+)\$\$/g, (_, math) => {
    const idx = tokens.length;
    tokens.push(`<span class="math-inline">$$${escapeHtmlText(math)}$$</span>`);
    return `\u0000TOK${idx}\u0000`;
  });

  work = escapeHtmlText(work);

  // Images: ![alt](url)
  work = work.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1" />');
  // Links: [label](url)
  work = work.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, '<a href="$2">$1</a>');
  // Bold & Italic
  work = work.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  work = work.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  work = work.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');

  return work.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

export function markdownToHtml(input) {
  const src = String(input ?? '').replace(/\r\n/g, '\n').trim();
  if (!src) return '';

  const lines = src.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block: ```lang
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1];
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const cls = lang ? ` class="language-${escapeHtmlText(lang)}"` : '';
      out.push(`<pre><code${cls}>${escapeHtmlText(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Display math block: $$ ... $$
    if (line.trim().startsWith('$$')) {
      const mathLines = [];
      const singleLine = line.trim().match(/^\$\$(.+)\$\$$/);
      if (singleLine) {
        out.push(`<div class="math-block">$$${escapeHtmlText(singleLine[1].trim())}$$</div>`);
        i++;
        continue;
      }
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('$$')) {
        mathLines.push(lines[i]);
        i++;
      }
      i++;
      out.push(`<div class="math-block">$$\n${escapeHtmlText(mathLines.join('\n'))}\n$$</div>`);
      continue;
    }

    // Heading: # to ######
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${formatInline(headingMatch[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote: > ...
    if (line.trimStart().startsWith('> ')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trimStart().startsWith('> ')) {
        quoteLines.push(lines[i].trimStart().slice(2));
        i++;
      }
      out.push(`<blockquote><p>${formatInline(quoteLines.join(' '))}</p></blockquote>`);
      continue;
    }

    // Unordered list: - or *
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*]\s+/, '').trim())}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list: 1. ...
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, '').trim())}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph: collect contiguous non-block lines
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].match(/^```/) &&
      !lines[i].trim().startsWith('$$') &&
      !lines[i].match(/^#{1,6}\s+/) &&
      !lines[i].trimStart().startsWith('> ') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${formatInline(paraLines.join(' '))}</p>`);
  }

  return out.join('\n');
}
