export function normalizeLyricsVariant(value) {
  return value === 'pronunciation' || value === 'translation' ? value : 'original';
}

export function lyricLocalizationParams(variant) {
  return {extend:'ttmlLocalizations', ...(normalizeLyricsVariant(variant) !== 'original'
    ? {'l[lyrics]':'en','l[script]':'en-Latn'} : {})};
}

const localName = name => name.split(':').at(-1);
const attribute = (node, name) => node.attributes.find(item => localName(item.name) === name)?.value || '';

// don't rebuild Apple's text, only cut pieces out. rebuilding could change its timing
// and singer tags
function parseXml(source) {
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?([A-Za-z_][\w.:-]*)(?=\s|\/?>)(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  const nodes = [], stack = [];
  let match;
  while ((match = tokens.exec(source))) {
    if (!match[1]) continue;
    if (nodes.length > 50000 || stack.length > 64) throw Error('Invalid lyrics');
    if (match[0].startsWith('</')) {
      const node = stack.pop();
      if (!node || node.name !== match[1]) throw Error('Invalid lyrics');
      node.closeStart = match.index; node.end = tokens.lastIndex;
      continue;
    }
    const node = {name:match[1], start:match.index, openEnd:tokens.lastIndex,
      closeStart:tokens.lastIndex, end:tokens.lastIndex, parent:stack.at(-1), attributes:[]};
    const attrs = /([A-Za-z_][\w.:-]*)\s*=\s*(["'])([\s\S]*?)\2/g;
    let attr;
    while ((attr = attrs.exec(match[0]))) node.attributes.push({name:attr[1],value:attr[3]});
    nodes.push(node);
    if (!/\/\s*>$/.test(match[0])) stack.push(node);
  }
  if (stack.length || !nodes.length || localName(nodes[0].name) !== 'tt' ||
      nodes.some((node,index) => index > 0 && !node.parent)) throw Error('Invalid lyrics');
  return nodes;
}

function inside(node, name) {
  for (let parent = node.parent; parent; parent = parent.parent) if (localName(parent.name) === name) return true;
  return false;
}

export function selectLyricTtml(value, choice = 'original') {
  if (typeof value !== 'string' || value.length > 1000000 || /<!DOCTYPE|<!ENTITY/i.test(value)) return null;
  try {
    const variant = normalizeLyricsVariant(choice), nodes = parseXml(value), overlays = new Map(), edits = [];
    const kind = variant === 'translation' ? 'translation' : 'transliteration';
    if (variant !== 'original') {
      for (const node of nodes) {
        if (!inside(node,'head') || !['text',kind].includes(localName(node.name))) continue;
        let group = node;
        while (group && localName(group.name) !== kind) group = group.parent;
        const key = attribute(node,'for');
        if (!group || !key) continue;
        const content = attribute(node,'text') || value.slice(node.openEnd,node.closeStart);
        if (content.replace(/<[^>]*>/g,'').trim()) overlays.set(key,{content,language:attribute(group,'lang')});
      }
    }
    for (const node of nodes) {
      if (inside(node,'head') && ['translations','transliterations'].includes(localName(node.name))) {
        edits.push({start:node.start,end:node.end,text:''});
      } else if (localName(node.name) === 'p' && inside(node,'body')) {
        const selected = overlays.get(attribute(node,'key'));
        if (!selected) continue;
        let opening = value.slice(node.start,node.openEnd);
        if (/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(selected.language)) {
          opening = opening.replace(/\s+xml:lang\s*=\s*(["'])[\s\S]*?\1/g,'')
            .replace(/>$/,` xml:lang="${selected.language}">`);
        }
        edits.push({start:node.start,end:node.end,text:opening + selected.content + value.slice(node.closeStart,node.end)});
      }
    }
    const parts = [];
    let boundary = 0;
    for (const edit of edits.sort((a,b) => a.start-b.start)) {
      if (edit.start < boundary) throw Error('Invalid lyrics');
      parts.push(value.slice(boundary,edit.start),edit.text);
      boundary = edit.end;
    }
    parts.push(value.slice(boundary));
    return parts.join('');
  } catch { return null; }
}
