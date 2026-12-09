/**
 * Arabic text pulled out of PDFs often comes back in *visual* order (right-to-left letters stored left-to-right, so each
 * line is reversed) and in "presentation forms" (the shaped glyphs ﺔ ﺳ ﺎ instead of the letters ة س ا). Search and the
 * model both read that as gibberish. This puts such lines back in reading order with plain letters.
 *
 * A line is treated as visual-order only when it contains presentation forms: PDFs that store real letters are already
 * in logical order and are left alone.
 */

const PRESENTATION_FORMS = /[ﭐ-﷿ﹰ-﻿]/;
const ARABIC_MARK = /[ؐ-ًؚ-ٰٟۖ-ۭ]/;
const LTR_RUN = /[0-9٠-٩۰-۹A-Za-z]+(?:[.,:/][0-9٠-٩۰-۹A-Za-z]+)*/g;
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' };

/** Reverses a visual-order line: letters with their marks stay together, numbers and Latin words keep their own order. */
function reverseVisualLine(line: string): string {
  const clusters: string[] = [];
  for (const ch of line) {
    if (ARABIC_MARK.test(ch) && clusters.length) clusters[clusters.length - 1] += ch;
    else clusters.push(ch);
  }
  const reversed = clusters
    .reverse()
    .map((c) => MIRROR[c] ?? c)
    .join('');
  // Digit and Latin runs were stored left-to-right inside the visual line; flip them back.
  return reversed.replace(LTR_RUN, (run) => [...run].reverse().join(''));
}

export function hasPresentationForms(text: string): boolean {
  return PRESENTATION_FORMS.test(text);
}

/** Repairs visual-order, presentation-form Arabic lines; other lines are returned untouched. */
export function repairArabicPdfText(text: string): string {
  if (!hasPresentationForms(text)) return text;
  return text
    .split('\n')
    .map((line) => {
      if (!hasPresentationForms(line)) return line;
      const indent = /^\s*/.exec(line)![0];
      // Reverse first, then NFKC: NFKC turns a lam-alef ligature into two letters in logical order, which must not be reversed.
      // PDF fonts often use the Persian yeh / keheh and Urdu heh glyphs for Arabic ي / ك / ه.
      return indent + reverseVisualLine(line.trim()).normalize('NFKC').replace(/\u06CC/g, '\u064A').replace(/\u06A9/g, '\u0643').replace(/\u06BE/g, '\u0647');
    })
    .join('\n');
}

/**
 * Search form of Arabic text (the same mapping as the `knowledge_normalize` SQL function): no vowel marks or tatweel,
 * one alef, ى→ي, ة→ه, Persian yeh/keheh → Arabic, article prefixes (ال، وال، بال، فال، كال، لل) stripped. Used for
 * matching only; stored text keeps its spelling.
 */
export const ARABIC_SEARCH_FROM = 'أإآٱىةیک';
export const ARABIC_SEARCH_TO = 'اااايهيك';
const SEARCH_DROP = /[\u064B-\u0652\u0670\u0640]/g;
const ARTICLE_PREFIX = /(^|[^\u0621-\u064A])(وبال|وكال|ولل|فبال|وال|فال|بال|كال|لل|ال)([\u0621-\u064A]{2,})/g;
export function normalizeArabicForSearch(text: string): string {
  let out = text.replace(SEARCH_DROP, '');
  for (let i = 0; i < ARABIC_SEARCH_FROM.length; i++) out = out.split(ARABIC_SEARCH_FROM[i]!).join(ARABIC_SEARCH_TO[i]!);
  return out.replace(ARTICLE_PREFIX, '$1$3');
}
