'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Circle, Eraser, Highlighter, Minus, PenLine, Plus, Square, Trash2, Type, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { WbStroke, WbTool, WhiteboardState } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { classroomApi } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const COLORS = ['#16181D', '#D92D20', '#1570EF', '#079455', '#DC6803', '#7A5AF8'];
const WIDTHS = [0.002, 0.005, 0.012];
const MAX_POINTS = 1900;
const TOOLS: { tool: WbTool; Icon: typeof PenLine }[] = [
  { tool: 'pen', Icon: PenLine },
  { tool: 'highlighter', Icon: Highlighter },
  { tool: 'eraser', Icon: Eraser },
  { tool: 'line', Icon: Minus },
  { tool: 'rect', Icon: Square },
  { tool: 'ellipse', Icon: Circle },
  { tool: 'text', Icon: Type },
];

type Draft = Omit<WbStroke, 'userId'>;

function paint(ctx: CanvasRenderingContext2D, w: number, h: number, strokes: Draft[], bg: HTMLImageElement | null) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  if (bg?.complete && bg.naturalWidth) {
    const r = Math.min(w / bg.naturalWidth, h / bg.naturalHeight);
    ctx.drawImage(bg, (w - bg.naturalWidth * r) / 2, (h - bg.naturalHeight * r) / 2, bg.naturalWidth * r, bg.naturalHeight * r);
  }
  for (const s of strokes) {
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < s.points.length; i += 2) pts.push([s.points[i]! * w, s.points[i + 1]! * h]);
    if (!pts.length) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, s.width * w);
    ctx.strokeStyle = s.tool === 'eraser' ? '#ffffff' : s.color;
    ctx.fillStyle = s.color;
    if (s.tool === 'highlighter') ctx.globalAlpha = 0.35;
    const [a, b] = [pts[0]!, pts.at(-1)!];
    ctx.beginPath();
    switch (s.tool) {
      case 'line':
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        break;
      case 'rect':
        ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
        break;
      case 'ellipse':
        ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'text':
        ctx.font = `${Math.max(12, s.width * w * 6)}px sans-serif`;
        ctx.fillText(s.text ?? '', a[0], a[1]);
        break;
      default:
        ctx.moveTo(a[0], a[1]);
        for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
        if (pts.length === 1) ctx.lineTo(a[0] + 0.1, a[1] + 0.1);
        ctx.stroke();
    }
    ctx.restore();
  }
}

/** Keeps every other point until the stroke fits the limit the server accepts. */
function thin(points: number[]): number[] {
  let p = points;
  while (p.length > MAX_POINTS * 2) p = p.filter((_, i) => Math.floor(i / 2) % 2 === 0 || i >= p.length - 2);
  return p;
}

export function Whiteboard({
  sessionId,
  board,
  canDraw,
  isHost,
  onDraw,
  onUndo,
}: {
  sessionId: string;
  board: WhiteboardState;
  canDraw: boolean;
  isHost: boolean;
  onDraw: (s: Draft) => void;
  onUndo: () => void;
}) {
  const { t, f, fill } = useI18n();
  const w = t.live.board;
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const draft = useRef<Draft | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<WbTool>('pen');
  const [color, setColor] = useState(COLORS[0]!);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [textAt, setTextAt] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const [bg, setBg] = useState<HTMLImageElement | null>(null);
  const page = board.pages[board.current] ?? board.pages[0]!;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const cw = e!.contentRect.width;
      setSize({ w: cw, h: (cw * 9) / 16 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!page?.background) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the image when the page has none
      setBg(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => setBg(img);
    img.src = page.background;
  }, [page?.background]);

  const redraw = useCallback(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(size.w * dpr)) {
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(ctx, size.w, size.h, draft.current ? [...page.strokes, draft.current] : page.strokes, bg);
  }, [size, page, bg]);

  useEffect(redraw, [redraw]);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))] as const;
  };

  const down = (e: React.PointerEvent) => {
    if (!canDraw) return;
    const [x, y] = pos(e);
    if (tool === 'text') {
      setTextAt({ x, y });
      setText('');
      return;
    }
    canvas.current!.setPointerCapture(e.pointerId);
    draft.current = { id: crypto.randomUUID().slice(0, 12), tool, color, width: tool === 'highlighter' ? width * 3 : tool === 'eraser' ? width * 4 : width, points: [x, y] };
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    const d = draft.current;
    if (!d) return;
    const [x, y] = pos(e);
    if (d.tool === 'pen' || d.tool === 'highlighter' || d.tool === 'eraser') {
      const [px, py] = [d.points.at(-2)!, d.points.at(-1)!];
      if (Math.hypot(x - px, y - py) < 0.002) return;
      d.points.push(x, y);
    } else d.points = [d.points[0]!, d.points[1]!, x, y];
    redraw();
  };
  const up = () => {
    const d = draft.current;
    draft.current = null;
    if (!d) return;
    if (d.points.length === 2) d.points.push(d.points[0]! + 0.0005, d.points[1]! + 0.0005);
    onDraw({ ...d, points: thin(d.points) });
  };
  const commitText = () => {
    if (textAt && text.trim()) onDraw({ id: crypto.randomUUID().slice(0, 12), tool: 'text', color, width, points: [textAt.x, textAt.y, textAt.x, textAt.y], text: text.trim().slice(0, 500) });
    setTextAt(null);
  };

  const control = async (input: Parameters<typeof classroomApi.board>[1]) => {
    try {
      await classroomApi.board(sessionId, input);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-card p-1.5" role="toolbar" aria-label={w.tools}>
        {canDraw && (
          <>
            {TOOLS.map(({ tool: tl, Icon }) => (
              <Button key={tl} variant={tool === tl ? 'sun' : 'ghost'} size="icon" aria-label={w.toolNames[tl]} aria-pressed={tool === tl} onClick={() => setTool(tl)}>
                <Icon aria-hidden />
              </Button>
            ))}
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
            {COLORS.map((c) => (
              <button key={c} type="button" aria-label={fill(w.color, { c })} aria-pressed={color === c} onClick={() => setColor(c)} className={cn('size-7 rounded-full border-2', color === c ? 'border-sun' : 'border-transparent')} style={{ background: c }} />
            ))}
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
            {WIDTHS.map((v, i) => (
              <Button key={v} variant={width === v ? 'sun' : 'ghost'} size="icon" aria-label={w.sizes[i]!} aria-pressed={width === v} onClick={() => setWidth(v)}>
                <span className="rounded-full bg-current" style={{ width: 4 + i * 5, height: 4 + i * 5 }} aria-hidden />
              </Button>
            ))}
            <Button variant="ghost" size="icon" aria-label={w.undo} onClick={onUndo}>
              <Undo2 aria-hidden />
            </Button>
          </>
        )}
        {!canDraw && <span className="px-2 text-sm text-muted-foreground">{w.viewOnly}</span>}
        <span className="ms-auto flex items-center gap-1.5">
          {isHost && (
            <label className="flex items-center gap-2 px-2 text-sm">
              <Switch checked={board.studentsCanDraw} onCheckedChange={(v) => void control({ action: 'drawing', studentsCanDraw: v })} />
              {w.studentsDraw}
            </label>
          )}
          {isHost && (
            <Button variant="ghost" size="icon" aria-label={w.prev} disabled={board.current === 0} onClick={() => void control({ action: 'page', page: board.current - 1 })}>
              <ChevronLeft aria-hidden className="rtl:rotate-180" />
            </Button>
          )}
          <span className="text-sm tabular-nums text-muted-foreground">{fill(w.page, { n: f.number(board.current + 1), total: f.number(board.pages.length) })}</span>
          {isHost && (
            <>
              <Button variant="ghost" size="icon" aria-label={w.next} disabled={board.current >= board.pages.length - 1} onClick={() => void control({ action: 'page', page: board.current + 1 })}>
                <ChevronRight aria-hidden className="rtl:rotate-180" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={w.addPage} onClick={() => void control({ action: 'addPage', background: null })}>
                <Plus aria-hidden />
              </Button>
              <Button variant="ghost" size="icon" aria-label={w.clear} onClick={() => void control({ action: 'clear', page: board.current })}>
                <Trash2 aria-hidden />
              </Button>
            </>
          )}
        </span>
      </div>
      <div ref={wrap} className="relative w-full overflow-hidden rounded-xl" dir="ltr">
        <canvas
          ref={canvas}
          role="img"
          aria-label={w.canvas}
          style={{ width: size.w, height: size.h, touchAction: 'none', cursor: canDraw ? (tool === 'text' ? 'text' : 'crosshair') : 'default' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
        {textAt && (
          <input
            autoFocus
            aria-label={w.toolNames.text}
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onBlur={commitText}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitText();
              if (e.key === 'Escape') setTextAt(null);
            }}
            className="absolute rounded border border-sun bg-white px-1 text-sm text-ink outline-none"
            style={{ left: textAt.x * size.w, top: textAt.y * size.h - 18 }}
          />
        )}
      </div>
    </div>
  );
}
