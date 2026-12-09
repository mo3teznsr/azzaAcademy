/** A piece of a Markdown document, small enough to embed and to quote back. */
export interface TextChunk {
  /** The heading path it sits under, e.g. "Week 2 › Variables". */
  heading: string;
  text: string;
  tokenCount: number;
}

export interface ChunkOptions {
  /** Target size; a chunk is cut at a paragraph boundary near it. */
  targetTokens?: number;
  /** Hard cap; a single paragraph longer than this is split by sentences, then by words. */
  maxTokens?: number;
  /** Tokens repeated from the end of the previous chunk under the same heading, so a fact split across a cut is still found. */
  overlapTokens?: number;
}

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿ]/g;

/**
 * Rough token count without a tokenizer: ~4 characters per token for Latin text, ~2.5 for Arabic (Arabic script is
 * split into more tokens by common tokenizers). Good enough for sizing chunks.
 */
export function estimateTokens(text: string): number {
  const arabic = text.match(ARABIC)?.length ?? 0;
  const other = text.length - arabic;
  return Math.ceil(arabic / 2.5 + other / 4);
}

interface Section {
  path: string[];
  body: string;
}

/** Splits Markdown by ATX headings (#–######), keeping the heading path. Headings inside fenced code are ignored. */
function sections(markdown: string): Section[] {
  const out: Section[] = [];
  const path: string[] = [];
  let buf: string[] = [];
  let fenced = false;
  const flush = () => {
    const body = buf.join('\n').trim();
    if (body) out.push({ path: [...path], body });
    buf = [];
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const h = !fenced && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      const level = h[1]!.length;
      path.length = Math.min(path.length, level - 1);
      path[level - 1] = h[2]!.trim();
      path.length = level;
      continue;
    }
    buf.push(line);
  }
  flush();
  return out.map((s) => ({ ...s, path: s.path.filter(Boolean) }));
}

/** Breaks an over-long block into pieces under `max` tokens: by sentence, then by word. */
function splitLong(block: string, max: number): string[] {
  if (estimateTokens(block) <= max) return [block];
  const sentences = block.split(/(?<=[.!?؟。])\s+/);
  const units = sentences.length > 1 ? sentences : block.split(/\s+/);
  const joiner = sentences.length > 1 ? ' ' : ' ';
  const out: string[] = [];
  let cur = '';
  for (const u of units) {
    const next = cur ? cur + joiner + u : u;
    if (cur && estimateTokens(next) > max) {
      out.push(cur);
      cur = u;
    } else cur = next;
  }
  if (cur) out.push(cur);
  // A single "word" longer than max (e.g. a giant URL or minified data) is cut by characters.
  return out.flatMap((p) => (estimateTokens(p) <= max ? [p] : (p.match(new RegExp(`[\\s\\S]{1,${max * 3}}`, 'g')) ?? [])));
}

/** The last ~n tokens of a text, starting at a word boundary. */
function tail(text: string, n: number): string {
  if (n <= 0) return '';
  const words = text.split(/\s+/);
  const out: string[] = [];
  for (let i = words.length - 1; i >= 0 && estimateTokens(out.join(' ')) < n; i--) out.unshift(words[i]!);
  return out.join(' ');
}

/**
 * Markdown → chunks of about `targetTokens`, cut at paragraph boundaries inside each heading section. Tables and code
 * blocks stay whole unless they exceed `maxTokens`. Each chunk carries its heading path so search results can show
 * where they come from, and the model sees that context too.
 */
export function chunkMarkdown(markdown: string, opts: ChunkOptions = {}): TextChunk[] {
  const target = opts.targetTokens ?? 600;
  const max = Math.max(opts.maxTokens ?? 900, target);
  const overlap = Math.min(opts.overlapTokens ?? 80, Math.floor(target / 4));
  const chunks: TextChunk[] = [];

  for (const section of sections(markdown)) {
    const heading = section.path.join(' › ');
    // Paragraphs; a fenced code block is one paragraph even if it has blank lines.
    const paragraphs: string[] = [];
    let fence: string[] | null = null;
    for (const para of section.body.split(/\n{2,}/)) {
      if (fence) {
        fence.push(para);
        if (/(```|~~~)\s*$/.test(para)) (paragraphs.push(fence.join('\n\n')), (fence = null));
        continue;
      }
      const opens = (para.match(/^\s*(```|~~~)/gm) ?? []).length;
      if (opens % 2 === 1) fence = [para];
      else paragraphs.push(para);
    }
    if (fence) paragraphs.push(fence.join('\n\n'));

    let cur: string[] = [];
    let carry = '';
    const emit = () => {
      const text = [carry, ...cur].filter(Boolean).join('\n\n').trim();
      if (text) chunks.push({ heading, text, tokenCount: estimateTokens(text) });
      carry = tail(cur.join('\n\n'), overlap);
      cur = [];
    };
    for (const raw of paragraphs.map((p) => p.trim()).filter(Boolean)) {
      for (const piece of splitLong(raw, max)) {
        const size = estimateTokens([carry, ...cur, piece].join('\n\n'));
        if (cur.length && size > target) emit();
        cur.push(piece);
      }
    }
    if (cur.length) emit();
  }
  return chunks;
}
