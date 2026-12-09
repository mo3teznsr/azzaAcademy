'use client';

import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { chatWidgetApi, type WidgetMessage } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

const TOKEN_KEY = 'azza-chat-token';
const POLL_MS = 4000;

/** "Chat with us" bubble on the public site: messages land in the staff inbox (Admin › Inbox). */
export function ChatWidget() {
  const { t, locale } = useI18n();
  const w = t.chatWidget;
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [messages, setMessages] = useState<WidgetMessage[]>([]);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the saved chat once on mount (browser only)
    setToken(window.localStorage.getItem(TOKEN_KEY));
  }, []);

  useEffect(() => {
    if (!open || !token) return;
    let alive = true;
    const load = () =>
      chatWidgetApi.messages(token).then(
        (r) => alive && setMessages(r.messages),
        (e: Error) => {
          // A lost or expired chat: start fresh.
          if (e.message === '404') {
            window.localStorage.removeItem(TOKEN_KEY);
            if (alive) setToken(null);
          }
        },
      );
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open, token]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, open]);

  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!token) {
        const r = await chatWidgetApi.start({ text: body, name: name.trim() || undefined, email: email.trim() || undefined, locale, source: window.location.pathname.slice(0, 120) });
        window.localStorage.setItem(TOKEN_KEY, r.token);
        setToken(r.token);
        setMessages(r.messages);
      } else {
        setMessages((m) => [...m, { id: `local-${Date.now()}`, mine: true, body, createdAt: new Date().toISOString() }]);
        await chatWidgetApi.send(token, body);
      }
      setText('');
    } catch (e) {
      setError((e as Error).message === '429' ? w.tooFast : w.failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!open && (
        <Button type="button" variant="ink" size="icon" aria-label={w.open} onClick={() => setOpen(true)} className="fixed bottom-5 end-5 z-40 size-14 rounded-full shadow-lg print:hidden">
          <MessageCircle aria-hidden className="size-6" />
        </Button>
      )}
      {open && (
        <section role="dialog" aria-label={w.title} className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(600px,85dvh)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:inset-x-auto sm:end-5 sm:bottom-5 sm:w-96">
          <header className="flex items-center justify-between gap-2 bg-ink px-4 py-3 text-white">
            <div>
              <h2 className="font-semibold">{w.title}</h2>
              <p className="text-[12px] text-white/75">{w.subtitle}</p>
            </div>
            <Button variant="ghost" size="icon" aria-label={w.close} onClick={() => setOpen(false)} className="text-white hover:bg-white/10">
              <X aria-hidden />
            </Button>
          </header>
          <div className="flex-1 overflow-y-auto p-3" aria-live="polite">
            {!token && messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{w.intro}</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {messages.map((m) => (
                  <li key={m.id} className={cn('max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap', m.mine ? 'self-end bg-ink text-white' : 'self-start bg-muted')}>
                    {!m.mine && <span className="mb-0.5 block text-[11px] font-semibold text-muted-foreground">{w.team}</span>}
                    {m.body}
                  </li>
                ))}
              </ol>
            )}
            <div ref={end} />
          </div>
          <form className="flex flex-col gap-2 border-t border-border p-3" onSubmit={(e) => (e.preventDefault(), void submit())}>
            {!token && (
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="cw-name" className="text-[12px]">
                    {w.name}
                  </Label>
                  <Input id="cw-name" value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="cw-email" className="text-[12px]">
                    {w.email}
                  </Label>
                  <Input id="cw-email" type="email" dir="ltr" value={email} maxLength={200} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
                </div>
              </div>
            )}
            <Label htmlFor="cw-text" className="sr-only">
              {w.placeholder}
            </Label>
            <div className="flex items-end gap-2">
              <Textarea
                id="cw-text"
                rows={2}
                maxLength={2000}
                value={text}
                placeholder={w.placeholder}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                className="resize-none"
              />
              <Button type="submit" variant="ink" size="icon" aria-label={w.send} disabled={busy || !text.trim()}>
                <Send aria-hidden />
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-[12px] text-danger-fg">
                {error}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">{w.privacy}</p>
          </form>
        </section>
      )}
    </>
  );
}
