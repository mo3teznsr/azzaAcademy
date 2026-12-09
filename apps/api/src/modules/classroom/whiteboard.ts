import type { WbPage, WbStroke, WhiteboardState } from '@azza/shared';

export const MAX_PAGES = 30;
export const MAX_STROKES_PER_PAGE = 3000;

const newPage = (n: number, background: string | null = null): WbPage => ({ id: `p${n}`, background, strokes: [] });

/** In-memory whiteboards, one per live session (a class is short-lived; the board is saved as a file when it ends). */
export class WhiteboardStore {
  private readonly boards = new Map<string, WhiteboardState>();
  private pageSeq = 0;

  get(sessionId: string): WhiteboardState {
    let b = this.boards.get(sessionId);
    if (!b) {
      b = { pages: [newPage(++this.pageSeq)], current: 0, studentsCanDraw: false };
      this.boards.set(sessionId, b);
    }
    return b;
  }

  has(sessionId: string) {
    return this.boards.has(sessionId);
  }

  /** Adds a stroke to the current page; returns the page index, or null when the page is full. Replaces a stroke with the same id. */
  draw(sessionId: string, stroke: WbStroke): number | null {
    const b = this.get(sessionId);
    const page = b.pages[b.current]!;
    const i = page.strokes.findIndex((s) => s.id === stroke.id);
    if (i >= 0) {
      if (page.strokes[i]!.userId !== stroke.userId) return null;
      page.strokes[i] = stroke;
      return b.current;
    }
    if (page.strokes.length >= MAX_STROKES_PER_PAGE) return null;
    page.strokes.push(stroke);
    return b.current;
  }

  /** Removes the user's latest stroke on the current page. */
  undo(sessionId: string, userId: string): { page: number; strokeId: string } | null {
    const b = this.get(sessionId);
    const page = b.pages[b.current]!;
    for (let i = page.strokes.length - 1; i >= 0; i--) {
      if (page.strokes[i]!.userId === userId) {
        const [s] = page.strokes.splice(i, 1);
        return { page: b.current, strokeId: s!.id };
      }
    }
    return null;
  }

  clear(sessionId: string, page: number) {
    const p = this.get(sessionId).pages[page];
    if (p) p.strokes = [];
  }

  setPage(sessionId: string, page: number) {
    const b = this.get(sessionId);
    if (page >= 0 && page < b.pages.length) b.current = page;
  }

  addPage(sessionId: string, background: string | null): boolean {
    const b = this.get(sessionId);
    if (b.pages.length >= MAX_PAGES) return false;
    b.pages.push(newPage(++this.pageSeq, background));
    b.current = b.pages.length - 1;
    return true;
  }

  setStudentsCanDraw(sessionId: string, value: boolean) {
    this.get(sessionId).studentsCanDraw = value;
  }

  drop(sessionId: string) {
    this.boards.delete(sessionId);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Renders the board's pages as one SVG (pages stacked), for the class files after the session. */
export function whiteboardSvg(state: WhiteboardState, width = 1600, height = 900): string {
  const pages = state.pages.filter((p) => p.strokes.length || p.background);
  const gap = 40;
  const total = Math.max(1, pages.length) * (height + gap) - gap;
  const parts: string[] = [];
  pages.forEach((p, i) => {
    const oy = i * (height + gap);
    parts.push(`<g transform="translate(0 ${oy})"><rect width="${width}" height="${height}" fill="#ffffff" stroke="#d6d4cc"/>`);
    if (p.background) parts.push(`<image href="${esc(p.background)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>`);
    for (const s of p.strokes) {
      const pts: [number, number][] = [];
      for (let k = 0; k + 1 < s.points.length; k += 2) pts.push([s.points[k]! * width, s.points[k + 1]! * height]);
      if (!pts.length) continue;
      const w = Math.max(1, s.width * width).toFixed(1);
      const color = s.tool === 'eraser' ? '#ffffff' : s.color;
      const first = pts[0]!;
      const last = pts.at(-1)!;
      const common = `stroke="${color}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round"${s.tool === 'highlighter' ? ' stroke-opacity="0.35"' : ''}`;
      switch (s.tool) {
        case 'line':
          parts.push(`<line x1="${first[0].toFixed(1)}" y1="${first[1].toFixed(1)}" x2="${last[0].toFixed(1)}" y2="${last[1].toFixed(1)}" ${common}/>`);
          break;
        case 'rect':
          parts.push(`<rect x="${Math.min(first[0], last[0]).toFixed(1)}" y="${Math.min(first[1], last[1]).toFixed(1)}" width="${Math.abs(last[0] - first[0]).toFixed(1)}" height="${Math.abs(last[1] - first[1]).toFixed(1)}" ${common}/>`);
          break;
        case 'ellipse':
          parts.push(`<ellipse cx="${((first[0] + last[0]) / 2).toFixed(1)}" cy="${((first[1] + last[1]) / 2).toFixed(1)}" rx="${(Math.abs(last[0] - first[0]) / 2).toFixed(1)}" ry="${(Math.abs(last[1] - first[1]) / 2).toFixed(1)}" ${common}/>`);
          break;
        case 'text':
          parts.push(`<text x="${first[0].toFixed(1)}" y="${first[1].toFixed(1)}" fill="${color}" font-family="sans-serif" font-size="${(Math.max(12, s.width * width * 6)).toFixed(0)}">${esc(s.text ?? '')}</text>`);
          break;
        default:
          parts.push(`<polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" ${common}/>`);
      }
    }
    parts.push('</g>');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${total}" width="${width}" height="${total}">${parts.join('')}</svg>`;
}
