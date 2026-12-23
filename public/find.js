// The Find box's matching: which sessions, projects, pages and actions fit what the person typed,
// best first. Pure text work, tested on its own (test/find.test.js).

// Lower case, accents dropped, so "resume" finds "Résumé".
const plain = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const wordsOf = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// How well one typed word fits: the start of the title, the start of a word in it, inside it, then
// the same for the other text (project, branch, model, who started it).
function wordScore(word, title, titleWords, extra, extraWords) {
  if (title.startsWith(word)) return 12;
  if (titleWords.includes(word)) return 10;
  if (titleWords.some((w) => w.startsWith(word))) return 8;
  if (title.includes(word)) return 5;
  if (extraWords.some((w) => w.startsWith(word))) return 3;
  if (extra.includes(word)) return 1;
  return 0;
}

// item: { title, extra?: string[], boost?: number }. Every typed word has to fit somewhere; 0 means
// the item does not match.
export function matchScore(query, item) {
  const typed = plain(query).split(/\s+/).filter(Boolean);
  if (!typed.length) return 0;
  const title = plain(item.title);
  const titleWords = wordsOf(item.title);
  const extra = plain((item.extra ?? []).filter(Boolean).join(' '));
  const extraWords = wordsOf(extra);
  let total = 0;
  for (const word of typed) {
    const s = wordScore(word, title, titleWords, extra, extraWords);
    if (!s) return 0;
    total += s;
  }
  if (title === typed.join(' ')) total += 20;
  return total + (item.boost ?? 0);
}

// The best matches first; items that fit equally well keep the order they came in.
export function rank(query, items, limit = 40) {
  return items
    .map((item, i) => ({ item, i, score: matchScore(query, item) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item);
}

// The title in pieces, with the typed letters marked: [{ text, hit }]. The pieces always join back
// into the same title.
export function pieces(title, query) {
  const text = String(title ?? '');
  const typed = [...new Set(plain(query).split(/\s+/).filter(Boolean))];
  // Letters that change length without their accents cannot be lined up, so nothing is marked then.
  const low = plain(text);
  if (!typed.length || low.length !== text.length) return text ? [{ text, hit: false }] : [];
  const hits = new Array(text.length).fill(false);
  for (const word of typed) {
    for (let at = low.indexOf(word); at !== -1; at = low.indexOf(word, at + word.length)) hits.fill(true, at, at + word.length);
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === hits[i]) last.text += text[i];
    else out.push({ text: text[i], hit: hits[i] });
  }
  return out;
}
