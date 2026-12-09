'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { MicOff, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { CLASS_REACTIONS, type ClassPollView } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { classroomApi, type ClassroomSnapshot } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import type { FloatingReaction } from './use-classroom';

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

/** A button that opens the emoji tray. */
export function ReactionButton({ onReact }: { onReact: (emoji: string) => void }) {
  const { t } = useI18n();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="icon-lg" aria-label={t.live.classroom.react}>
          <span aria-hidden>😀</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="flex w-auto gap-1 p-1.5" side="top">
        {CLASS_REACTIONS.map((e) => (
          <button key={e} type="button" className="rounded-lg p-1.5 text-2xl transition-transform hover:scale-125 hover:bg-accent" aria-label={e} onClick={() => onReact(e)}>
            {e}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** Reactions float up over the stage for a few seconds. */
export function ReactionsOverlay({ items }: { items: FloatingReaction[] }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-end gap-2 px-4" aria-live="polite">
      {items.slice(-8).map((r) => (
        <span key={r.id} className="flex animate-in fade-in slide-in-from-bottom-6 flex-col items-center duration-500">
          <span className="text-3xl drop-shadow">{r.emoji}</span>
          <span className="max-w-20 truncate rounded bg-ink/70 px-1 text-[11px] text-white">{r.name}</span>
        </span>
      ))}
    </div>
  );
}

// ───────── polls ─────────

export function PollsPanel({ sessionId, polls, isHost }: { sessionId: string; polls: ClassPollView[]; isHost: boolean }) {
  const { t, f, fill } = useI18n();
  const p = t.live.classroom.polls;
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [anonymous, setAnonymous] = useState(true);
  const create = useMutation({
    mutationFn: () => classroomApi.createPoll(sessionId, { question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean), anonymous }),
    onSuccess: () => (setQuestion(''), setOptions(['', ''])),
    onError: err,
  });
  const vote = useMutation({ mutationFn: ({ id, i }: { id: string; i: number }) => classroomApi.vote(sessionId, id, i), onError: err });
  const close = useMutation({ mutationFn: (id: string) => classroomApi.closePoll(sessionId, id), onError: err });
  const ready = question.trim() && options.filter((o) => o.trim()).length >= 2;

  return (
    <div className="flex flex-col gap-4">
      {isHost && (
        <form className="flex flex-col gap-2 rounded-xl border border-border p-3" onSubmit={(e) => (e.preventDefault(), ready && create.mutate())}>
          <Label htmlFor="poll-q">{p.question}</Label>
          <Input id="poll-q" value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} />
          {options.map((o, i) => (
            <div key={i} className="flex gap-1.5">
              <Input aria-label={fill(p.option, { n: f.number(i + 1) })} placeholder={fill(p.option, { n: f.number(i + 1) })} value={o} maxLength={120} onChange={(e) => setOptions((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} />
              {options.length > 2 && (
                <Button type="button" variant="ghost" size="icon" aria-label={p.removeOption} onClick={() => setOptions((xs) => xs.filter((_, j) => j !== i))}>
                  <X aria-hidden />
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {options.length < 8 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setOptions((xs) => [...xs, ''])}>
                <Plus aria-hidden /> {p.addOption}
              </Button>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={anonymous} onCheckedChange={(v) => setAnonymous(v === true)} />
              {p.anonymous}
            </label>
          </div>
          <Button type="submit" variant="ink" size="sm" disabled={!ready || create.isPending}>
            {p.launch}
          </Button>
        </form>
      )}
      {polls.length === 0 && <p className="text-sm text-muted-foreground">{p.none}</p>}
      {[...polls].reverse().map((poll) => (
        <div key={poll.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <div className="flex items-start justify-between gap-2">
            <b className="text-sm">{poll.question}</b>
            <span className="shrink-0 text-[12px] text-muted-foreground">{poll.status === 'OPEN' ? fill(p.votes, { n: f.number(poll.total) }) : p.closed}</span>
          </div>
          <ul className="flex flex-col gap-1.5">
            {poll.options.map((o, i) => {
              const pct = poll.total ? Math.round((poll.counts[i]! / poll.total) * 100) : 0;
              const showResults = isHost || poll.myVote !== null || poll.status === 'CLOSED';
              return (
                <li key={i}>
                  <button
                    type="button"
                    disabled={isHost || poll.status !== 'OPEN' || vote.isPending}
                    aria-pressed={poll.myVote === i}
                    onClick={() => vote.mutate({ id: poll.id, i })}
                    className="relative w-full overflow-hidden rounded-lg border border-border px-3 py-2 text-start text-sm disabled:cursor-default"
                  >
                    {showResults && <span className="absolute inset-y-0 start-0 bg-sun/30" style={{ width: `${pct}%` }} aria-hidden />}
                    <span className="relative flex justify-between gap-2">
                      <span>
                        {poll.myVote === i && '✓ '}
                        {o}
                      </span>
                      {showResults && <span className="tabular-nums">{f.number(pct)}%</span>}
                    </span>
                  </button>
                  {isHost && poll.voters?.[i]?.length ? <p className="mt-0.5 text-[12px] text-muted-foreground">{poll.voters[i]!.join('، ')}</p> : null}
                </li>
              );
            })}
          </ul>
          {isHost && poll.status === 'OPEN' && (
            <Button variant="ghost" size="sm" className="self-start" onClick={() => close.mutate(poll.id)}>
              {p.close}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

// ───────── host controls ─────────

export function HostControls({ sessionId, snap }: { sessionId: string; snap: ClassroomSnapshot }) {
  const { t, f, fill } = useI18n();
  const c = t.live.classroom;
  const [rooms, setRooms] = useState(2);
  const [minutes, setMinutes] = useState(10);
  const [message, setMessage] = useState('');
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onError: err });
  const s = snap.state;
  const waiting = snap.waiting ?? [];

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="label-mono text-muted-foreground">{c.audio}</h3>
        <Button variant="secondary" onClick={() => run.mutate(async () => toast.success(fill(c.mutedN, { n: f.number((await classroomApi.muteAll(sessionId)).muted) })))}>
          <MicOff aria-hidden /> {c.muteAll}
        </Button>
        <label className="flex items-center justify-between gap-2 text-sm">
          {c.lockMics}
          <Switch checked={s.micsLocked} onCheckedChange={(v) => run.mutate(() => classroomApi.setLocks(sessionId, { mics: v }))} />
        </label>
        <label className="flex items-center justify-between gap-2 text-sm">
          {c.lockCams}
          <Switch checked={s.camsLocked} onCheckedChange={(v) => run.mutate(() => classroomApi.setLocks(sessionId, { cams: v }))} />
        </label>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="label-mono text-muted-foreground">{c.waitingRoom}</h3>
        <label className="flex items-center justify-between gap-2 text-sm">
          {c.waitingOn}
          <Switch checked={s.waitingRoom} onCheckedChange={(v) => run.mutate(() => classroomApi.setWaitingRoom(sessionId, v))} />
        </label>
        {waiting.length > 0 && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-sm">{fill(c.waitingN, { n: f.number(waiting.length) })}</span>
              <Button size="xs" variant="ink" onClick={() => run.mutate(() => classroomApi.admit(sessionId, 'all'))}>
                {c.admitAll}
              </Button>
            </div>
            <ul className="flex flex-col gap-1">
              {waiting.map((w) => (
                <li key={w.userId} className="flex items-center justify-between gap-2 rounded-lg bg-muted px-2 py-1.5 text-sm">
                  <bdi className="truncate">{w.name}</bdi>
                  <span className="flex gap-1">
                    <Button size="xs" variant="ink" onClick={() => run.mutate(() => classroomApi.admit(sessionId, w.userId))}>
                      {c.admit}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => run.mutate(() => classroomApi.deny(sessionId, w.userId))}>
                      {c.deny}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="label-mono text-muted-foreground">{c.breakouts}</h3>
        {snap.breakout.open ? (
          <>
            <ul className="flex flex-col gap-1.5">
              {(snap.breakout.rooms ?? []).map((r) => (
                <li key={r.number} className="rounded-lg bg-muted px-2 py-1.5 text-sm">
                  <b>{fill(c.room, { n: f.number(r.number) })}</b>: {r.members.map((m) => m.name).join('، ') || '—'}
                </li>
              ))}
            </ul>
            <form className="flex gap-1.5" onSubmit={(e) => (e.preventDefault(), message.trim() && run.mutate(async () => (await classroomApi.broadcast(sessionId, message.trim()), setMessage(''))))}>
              <Input aria-label={c.broadcast} placeholder={c.broadcast} value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} />
              <Button type="submit" size="sm" variant="secondary">
                {c.send}
              </Button>
            </form>
            <Button variant="onair" onClick={() => run.mutate(() => classroomApi.closeBreakouts(sessionId))}>
              {c.closeBreakouts}
            </Button>
          </>
        ) : (
          <form className="flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), run.mutate(() => classroomApi.openBreakouts(sessionId, { rooms, minutes })))}>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="br-rooms">{c.rooms}</Label>
                <Input id="br-rooms" type="number" min={2} max={20} value={rooms} onChange={(e) => setRooms(Number(e.target.value))} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="br-min">{c.minutes}</Label>
                <Input id="br-min" type="number" min={1} max={120} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
              </div>
            </div>
            <Button type="submit" variant="ink" disabled={run.isPending}>
              {c.openBreakouts}
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
