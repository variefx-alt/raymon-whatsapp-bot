const innerWidth = 28;
const marker = '╞ ● ';
const segmenter = new Intl.Segmenter(undefined, {granularity:'grapheme'});
const wide = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}\p{Regional_Indicator}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6\u20e3]/u;
const columns = text => Array.from(segmenter.segment(text), ({segment}) => wide.test(segment) ? 2 : 1)
  .reduce((total, width) => total + width, 0);

function wrap(text, width) {
  const lines = [];
  for (const paragraph of String(text).replace(/```+/g, "'").split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/u)) {
      if (line && columns(line) + 1 + columns(word) <= width) {
        line += ' ' + word;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const {segment} of segmenter.segment(word)) {
        if (columns(line) + columns(segment) > width) {
          lines.push(line);
          line = '';
        }
        line += segment;
      }
    }
    lines.push(line);
  }
  return lines;
}

function listBox(title, entries) {
  const [heading, ...rest] = wrap(String(title).toUpperCase(), innerWidth - columns('──〔  〕─'));
  const top = `──〔 ${heading} 〕`;
  const rows = [...rest, ...entries].flatMap(entry => wrap(entry, innerWidth - columns(marker) - 2))
    .map(line => `│ ${marker}${line}${' '.repeat(innerWidth - columns(marker) - columns(line) - 1)}│`);
  return ['```', `┌${top}${'─'.repeat(innerWidth - columns(top))}┐`, ...rows,
    `└${'─'.repeat(innerWidth)}┘`, '```'].join('\n');
}

function listSections(text, fallback) {
  const sections = [];
  let current = {title:fallback, entries:[]};
  for (const line of text.split('\n')) {
    const header = line.trim().match(/^(?:[\p{Extended_Pictographic}\uFE0F]+\s+)?\*([^*]+)\*$/u);
    if (header) {
      if (current.entries.length) sections.push(current);
      current = {title:header[1].replace(/^RAYMON BOT — /i,''), entries:[]};
    } else if (line.trim()) {
      current.entries.push(line.trim().replace(/^(?:•|[\p{Extended_Pictographic}\uFE0F]+)\s+/u,'')
        .replace(/^\*(\d+\.)\*/u,'$1'));
    }
  }
  if (current.entries.length) sections.push(current);
  return sections.map(({title, entries}) => listBox(title, entries)).join('\n\n');
}

module.exports = {listBox, listSections, columns};
