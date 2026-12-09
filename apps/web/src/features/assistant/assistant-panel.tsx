'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Plus, Sparkles, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AssistantActionView, AssistantMessageView } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ApiError, assistantApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/use-auth';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const THREADS_KEY = ['assistant', 'threads'] as const;

/** Floating button + side panel: the AI assistant, available in every signed-in area. */
export function AssistantLauncher() {
  const { t, dir } = useI18n();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <>
      <Button
        type="button"
        variant="ink"
        size="icon"
        aria-label={t.assistant.open}
        onClick={() => setOpen(true)}
        className="fixed bottom-5 end-5 z-40 size-12 rounded-full shadow-lg print:hidden"
      >
        <Sparkles aria-hidden />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side={dir === 'rtl' ? 'left' : 'right'} className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <AssistantChat />
        </SheetContent>
      </Sheet>
    </>
  );
}

function AssistantChat() {
  const { t, fill } = useI18n();
  const a = t.assistant;
  const { user, role } = useAuth();
  const qc = useQueryClient();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessageView[]>([]);
  const [actions, setActions] = useState<AssistantActionView[]>([]);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const threads = useQuery({ queryKey: THREADS_KEY, queryFn: assistantApi.threads });

  const errorText = (e: unknown) => {
    if (e instanceof ApiError && e.code === 'AI_NOT_CONFIGURED') return a.notConfigured;
    if (e instanceof ApiError && e.code === 'AI_DAILY_LIMIT') return a.limit;
    if (e instanceof ApiError && e.code === 'AI_PROVIDER_LIMIT') return a.providerLimit;
    if (e instanceof ApiError && e.code === 'AI_PROVIDER_ERROR') return a.providerError;
    return e instanceof Error ? e.message : String(e);
  };

  const send = useMutation({
    mutationFn: (body: string) => assistantApi.send(body, threadId ?? undefined),
    onMutate: (body) => {
      // Show the user's message at once; the server's copy replaces it.
      setMessages((m) => [...m, { id: `local-${Date.now()}`, role: 'USER', content: body, tools: [], toolName: null, citations: [], rating: null, createdAt: new Date().toISOString() }]);
    },
    onSuccess: (r) => {
      setThreadId(r.thread.id);
      setMessages((m) => [...m.filter((x) => !x.id.startsWith('local-')), ...r.messages]);
      setActions(r.pendingActions);
      void qc.invalidateQueries({ queryKey: THREADS_KEY });
    },
    onError: (e) => {
      setMessages((m) => m.filter((x) => !x.id.startsWith('local-')));
      toast.error(errorText(e));
    },
  });

  const open = useMutation({
    mutationFn: (id: string) => assistantApi.thread(id),
    onSuccess: (r) => (setThreadId(r.thread.id), setMessages(r.messages), setActions(r.pendingActions)),
    onError: (e) => toast.error(errorText(e)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => assistantApi.deleteThread(id),
    onSuccess: () => (reset(), void qc.invalidateQueries({ queryKey: THREADS_KEY })),
  });

  const decide = useMutation({
    mutationFn: async ({ action, ok }: { action: AssistantActionView; ok: boolean }) => (ok ? (await assistantApi.confirm(action.id)).message : (await assistantApi.cancel(action.id), null)),
    onSuccess: (message, { action }) => {
      setActions((xs) => xs.filter((x) => x.id !== action.id));
      if (message) setMessages((m) => [...m, message]);
      else toast(a.cancelled);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const rate = useMutation({
    mutationFn: ({ id, rating }: { id: string; rating: 1 | -1 | null }) => assistantApi.rate(id, rating),
    onSuccess: (_r, { id, rating }) => setMessages((m) => m.map((x) => (x.id === id ? { ...x, rating } : x))),
  });

  const reset = () => (setThreadId(null), setMessages([]), setActions([]));

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, actions.length, send.isPending]);

  const submit = (body = text) => {
    const v = body.trim();
    if (!v || send.isPending) return;
    setText('');
    send.mutate(v);
  };

  // Tool steps stay in the thread for the model; the panel shows what was used on the turn that used it.
  const visible = messages.filter((m) => m.role !== 'TOOL' && (m.role === 'USER' || m.content.trim() || m.tools.length));
  const suggestions = role ? a.suggestions[role] : [];

  return (
    <>
      <SheetHeader className="flex-row items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles className="size-4" aria-hidden /> {a.title}
          </SheetTitle>
          <SheetDescription className="sr-only">{fill(a.intro, { name: user?.name ?? '' })}</SheetDescription>
        </div>
        <div className="me-8 flex gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={a.history}>
                <History aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
              <DropdownMenuLabel>{a.history}</DropdownMenuLabel>
              {(threads.data ?? []).length === 0 && <DropdownMenuItem disabled>{a.noHistory}</DropdownMenuItem>}
              {(threads.data ?? []).map((th) => (
                <DropdownMenuItem key={th.id} onSelect={() => open.mutate(th.id)} className="truncate">
                  {th.title || '…'}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {threadId && (
            <Button variant="ghost" size="icon" aria-label={a.deleteChat} onClick={() => remove.mutate(threadId)}>
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label={a.newChat} onClick={reset}>
            <Plus aria-hidden />
          </Button>
        </div>
      </SheetHeader>

      <div className="flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {visible.length === 0 ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm">{fill(a.intro, { name: user?.name?.split(' ')[0] ?? '' })}</p>
            <div className="flex flex-col gap-2">
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => submit(s)} className="rounded-lg border border-border px-3 py-2 text-start text-sm transition-colors hover:bg-accent">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="flex flex-col gap-3">
            {visible.map((m) => (
              <MessageBubble key={m.id} m={m} onRate={(rating) => rate.mutate({ id: m.id, rating })} />
            ))}
          </ol>
        )}
        {actions.map((x) => (
          <div key={x.id} className="mt-3 rounded-lg border border-sun bg-sun/15 p-3">
            <p className="label-mono text-muted-foreground">{a.confirmTitle}</p>
            <p className="mt-1 text-sm font-medium">{x.summary}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="ink" disabled={decide.isPending} onClick={() => decide.mutate({ action: x, ok: true })}>
                {a.confirm}
              </Button>
              <Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => decide.mutate({ action: x, ok: false })}>
                {a.cancel}
              </Button>
            </div>
          </div>
        ))}
        {send.isPending && <p className="mt-3 animate-pulse text-sm text-muted-foreground">{a.thinking}</p>}
        <div ref={endRef} />
      </div>

      <form className="border-t border-border p-3" onSubmit={(e) => (e.preventDefault(), submit())}>
        <label htmlFor="assistant-input" className="sr-only">
          {a.placeholder}
        </label>
        <Textarea
          id="assistant-input"
          rows={2}
          maxLength={4000}
          value={text}
          placeholder={a.placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="resize-none"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[12px] text-muted-foreground">{a.hint}</span>
          <Button type="submit" size="sm" variant="ink" disabled={send.isPending || !text.trim()}>
            {a.send}
          </Button>
        </div>
      </form>
    </>
  );
}

function MessageBubble({ m, onRate }: { m: AssistantMessageView; onRate: (r: 1 | -1 | null) => void }) {
  const { t, fill } = useI18n();
  const a = t.assistant;
  const toolNames = a.tools as Record<string, string>;
  if (m.role === 'USER') {
    return (
      <li className="ms-8 self-end rounded-2xl rounded-ee-sm bg-ink px-3 py-2 text-sm whitespace-pre-wrap text-white">{m.content}</li>
    );
  }
  return (
    <li className="me-6 flex flex-col gap-1.5">
      {m.tools.length > 0 && <span className="text-[12px] text-muted-foreground">{fill(a.used, { tools: [...new Set(m.tools.map((x) => toolNames[x] ?? x))].join('، ') })}</span>}
      {m.content.trim() && <div className="rounded-2xl rounded-es-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap">{m.content}</div>}
      {m.citations.length > 0 && (
        <div className="text-[12px] text-muted-foreground">
          <span className="font-medium">{a.sources}:</span>{' '}
          {m.citations.map((c) => `[${c.n}] ${c.title}`).join(' · ')}
        </div>
      )}
      {m.content.trim() && !m.tools.length && (
        <div className="flex gap-1">
          <Button variant="ghost" size="xs" aria-label={a.helpful} aria-pressed={m.rating === 1} onClick={() => onRate(m.rating === 1 ? null : 1)} className={cn(m.rating === 1 && 'text-green-deep')}>
            <ThumbsUp aria-hidden className="size-3.5" />
          </Button>
          <Button variant="ghost" size="xs" aria-label={a.notHelpful} aria-pressed={m.rating === -1} onClick={() => onRate(m.rating === -1 ? null : -1)} className={cn(m.rating === -1 && 'text-danger-fg')}>
            <ThumbsDown aria-hidden className="size-3.5" />
          </Button>
        </div>
      )}
    </li>
  );
}
