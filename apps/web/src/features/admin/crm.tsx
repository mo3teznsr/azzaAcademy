'use client';

import { useDeferredValue, useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareText, Send } from 'lucide-react';
import { toast } from 'sonner';
import { CRM_CHANNELS, CRM_STAGES, CRM_STATUSES, SOCKET_EVENTS, type CrmChannelName, type CrmConversationDetail, type CrmStageName, type CrmStatusName } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Chip, type ChipTone } from '@/components/brand/status-chip';
import { PageTitle, Panel } from '@/components/brand/section';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/brand/states';
import { ApiError, crmApi } from '@/lib/api';
import { useAuth } from '@/lib/auth/use-auth';
import { useI18n } from '@/lib/i18n/provider';
import { useSocketEvent } from '@/lib/realtime/socket';
import { cn } from '@/lib/utils';
import { CrmAgentControls, CrmAgentSheet, CrmAgentSuggestion } from './crm-agent';

const KEY = ['admin', 'crm'] as const;
const ALL = '__all';
const CHANNEL_TONE: Record<CrmChannelName, ChipTone> = { WEBSITE: 'sky', WHATSAPP: 'sage', MESSENGER: 'outline', INSTAGRAM: 'peach' };

const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

/** Admin › Inbox: website chat, WhatsApp, Messenger and Instagram in one place, with the contact's pipeline stage and notes. */
export function AdminCrm() {
  const { t, f, fill } = useI18n();
  const c = t.admin.crmPage;
  const qc = useQueryClient();
  const [status, setStatus] = useState<CrmStatusName | typeof ALL>('OPEN');
  const [channel, setChannel] = useState<CrmChannelName | typeof ALL>(ALL);
  const [mine, setMine] = useState(false);
  const [text, setText] = useState('');
  const q = useDeferredValue(text);
  const [selected, setSelected] = useState<string | null>(null);
  const params = { status: status === ALL ? undefined : status, channel: channel === ALL ? undefined : channel, assignee: mine ? 'me' : undefined, q: q.trim() || undefined };
  const overview = useQuery({ queryKey: [...KEY, 'overview'], queryFn: crmApi.overview });
  const list = useQuery({ queryKey: [...KEY, 'list', params], queryFn: () => crmApi.conversations(params) });

  useSocketEvent<{ conversationId: string }>(SOCKET_EVENTS.CRM_MESSAGE, (e) => {
    void qc.invalidateQueries({ queryKey: [...KEY, 'list'] });
    void qc.invalidateQueries({ queryKey: [...KEY, 'overview'] });
    if (e.conversationId === selected) void qc.invalidateQueries({ queryKey: [...KEY, 'conversation', selected] });
  });
  useSocketEvent<{ conversationId?: string }>(SOCKET_EVENTS.CRM_CONVERSATION, (e) => {
    void qc.invalidateQueries({ queryKey: [...KEY, 'list'] });
    if (e?.conversationId && e.conversationId === selected) void qc.invalidateQueries({ queryKey: [...KEY, 'conversation', selected] });
  });

  const o = overview.data;
  return (
    <>
      <PageTitle title={c.title} aside={<CrmAgentSheet />} />
      {o && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {CRM_CHANNELS.map((ch) => (
            <Chip key={ch} tone={o.channels[ch] ? CHANNEL_TONE[ch] : 'dashed'}>
              {c.channels[ch]}
              {!o.channels[ch] && ` · ${c.notConnected}`}
            </Chip>
          ))}
          <span className="ms-auto text-muted-foreground">
            {fill(c.counts, { open: f.number(o.open), unassigned: f.number(o.unassigned) })}
            {o.medianFirstReplyMin !== null && ` · ${fill(c.firstReply, { m: f.number(o.medianFirstReplyMin) })}`}
          </span>
          {o.ai.configured && (o.ai.replies > 0 || o.ai.handoffs > 0) && (
            <span className="w-full text-end text-muted-foreground">{fill(c.ai.stats, { replies: f.number(o.ai.replies), handoffs: f.number(o.ai.handoffs), aiOnly: f.number(o.ai.aiOnlyConversations) })}</span>
          )}
        </div>
      )}
      <div className="grid min-h-[70dvh] items-stretch gap-4 xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        <Panel className="gap-3 p-3">
          <div className="flex flex-wrap gap-2">
            <Input aria-label={c.search} placeholder={c.search} value={text} onChange={(e) => setText(e.target.value)} />
            <Select value={status} onValueChange={(v) => setStatus(v as CrmStatusName | typeof ALL)}>
              <SelectTrigger className="flex-1" aria-label={c.status}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{c.allStatuses}</SelectItem>
                {CRM_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {c.statuses[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={channel} onValueChange={(v) => setChannel(v as CrmChannelName | typeof ALL)}>
              <SelectTrigger className="flex-1" aria-label={c.channel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{c.allChannels}</SelectItem>
                {CRM_CHANNELS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {c.channels[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant={mine ? 'sun' : 'ghost'} aria-pressed={mine} onClick={() => setMine((v) => !v)}>
              {c.mine}
            </Button>
          </div>
          {list.isPending ? (
            <LoadingBlock rows={5} height={56} />
          ) : list.isError ? (
            <ErrorState error={list.error} compact onRetry={() => list.refetch()} />
          ) : list.data.items.length === 0 ? (
            <EmptyState title={c.empty} body={c.emptyBody} />
          ) : (
            <ul className="-mx-1 flex flex-col overflow-y-auto">
              {list.data.items.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(r.id)}
                    aria-current={selected === r.id || undefined}
                    className={cn('flex w-full flex-col gap-1 rounded-lg px-2 py-2 text-start transition-colors hover:bg-accent', selected === r.id && 'bg-accent')}
                  >
                    <span className="flex items-center gap-2">
                      <bdi className="min-w-0 flex-1 truncate font-medium">{r.contact.name || c.unknown}</bdi>
                      {r.unread > 0 && <span className="rounded-full bg-sun px-1.5 text-[11px] font-semibold text-ink">{f.number(r.unread)}</span>}
                      <span className="shrink-0 text-[11px] text-muted-foreground">{f.time(r.lastMessageAt)}</span>
                    </span>
                    <span className="truncate text-[13px] text-muted-foreground">{r.preview}</span>
                    <span className="flex gap-1">
                      <Chip tone={CHANNEL_TONE[r.channel]}>{c.channels[r.channel]}</Chip>
                      <Chip>{c.stages[r.contact.stage]}</Chip>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {selected ? <Thread id={selected} /> : <Panel className="items-center justify-center text-sm text-muted-foreground">{c.pick}</Panel>}
      </div>
    </>
  );
}

function Thread({ id }: { id: string }) {
  const { t, f } = useI18n();
  const c = t.admin.crmPage;
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...KEY, 'conversation', id], queryFn: () => crmApi.conversation(id) });
  const canned = useQuery({ queryKey: [...KEY, 'canned'], queryFn: crmApi.canned, staleTime: 60_000 });
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [...KEY, 'conversation', id] });
    void qc.invalidateQueries({ queryKey: [...KEY, 'list'] });
  };
  const reply = useMutation({ mutationFn: (body: string) => crmApi.reply(id, body), onSuccess: () => (setDraft(''), refresh()), onError: (e) => (toast.error(errText(e)), refresh()) });
  const update = useMutation({ mutationFn: (p: { status?: CrmStatusName; assigneeId?: string | null }) => crmApi.update(id, p), onSuccess: refresh, onError: (e) => toast.error(errText(e)) });

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [q.data?.messages.length]);

  if (q.isPending) return <LoadingBlock rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const conv = d.conversation;
  const windowClosed = conv.replyWindowEndsAt !== null && new Date(conv.replyWindowEndsAt) < new Date();

  return (
    <>
      <Panel className="min-h-0 gap-0 p-0">
        <header className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <bdi className="min-w-0 flex-1 truncate font-semibold">{d.contact.name || c.unknown}</bdi>
          <Chip tone={CHANNEL_TONE[conv.channel]}>{c.channels[conv.channel]}</Chip>
          <CrmAgentControls detail={d} onChanged={refresh} />
          {conv.assigneeId === user?.id ? (
            <Button size="sm" variant="ghost" onClick={() => update.mutate({ assigneeId: null })}>
              {c.unassign}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => update.mutate({ assigneeId: user!.id })}>
              {conv.assigneeName ? `${c.takeOver} (${conv.assigneeName})` : c.assignMe}
            </Button>
          )}
          <Select value={conv.status} onValueChange={(v) => update.mutate({ status: v as CrmStatusName })}>
            <SelectTrigger className="w-32" aria-label={c.status}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CRM_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {c.statuses[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </header>
        <ol className="flex min-h-80 flex-1 flex-col gap-2 overflow-y-auto p-3" aria-live="polite">
          {d.messages.map((m) => (
            <li key={m.id} className={cn('flex max-w-[80%] flex-col gap-0.5', m.direction === 'OUT' ? 'self-end items-end' : 'self-start')}>
              <div className={cn('rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap', m.direction === 'OUT' ? (m.author === 'AI' ? 'bg-sky text-ink' : 'bg-ink text-white') : 'bg-muted')}>
                {m.body || (m.attachments.length ? `📎 ${m.attachments.map((a) => c.attachment[a.type as keyof typeof c.attachment] ?? a.type).join(', ')}` : '')}
              </div>
              <span className="text-[11px] text-muted-foreground">
                {m.direction === 'OUT' && `${m.authorName ?? ''} · `}
                {f.time(m.createdAt)}
                {m.direction === 'OUT' && ` · ${c.msgStatus[m.status]}`}
              </span>
              {m.error && <span className="text-[11px] text-danger-fg">{m.error}</span>}
            </li>
          ))}
          <div ref={end} />
        </ol>
        {windowClosed ? (
          <TemplateForm id={id} onSent={refresh} />
        ) : (
          <form className="border-t border-border p-3" onSubmit={(e) => (e.preventDefault(), draft.trim() && reply.mutate(draft.trim()))}>
            <CrmAgentSuggestion detail={d} onUse={setDraft} onChanged={refresh} />
            <Label htmlFor="crm-reply" className="sr-only">
              {c.reply}
            </Label>
            <Textarea
              id="crm-reply"
              rows={3}
              maxLength={4000}
              value={draft}
              placeholder={c.reply}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  if (draft.trim()) reply.mutate(draft.trim());
                }
              }}
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm">
                    <MessageSquareText aria-hidden /> {c.saved}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-72">
                  <DropdownMenuLabel>{c.saved}</DropdownMenuLabel>
                  {(canned.data ?? []).length === 0 && <DropdownMenuItem disabled>{c.noSaved}</DropdownMenuItem>}
                  {(canned.data ?? []).map((k) => (
                    <DropdownMenuItem key={k.id} onSelect={() => setDraft((v) => (v ? `${v}\n${k.body}` : k.body))}>
                      {k.title}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuItem
                    disabled={!draft.trim()}
                    onSelect={() => {
                      const title = draft.trim().split('\n')[0]!.slice(0, 60);
                      crmApi.addCanned(title, draft.trim()).then(() => (void qc.invalidateQueries({ queryKey: [...KEY, 'canned'] }), toast.success(c.savedReply)), (e) => toast.error(errText(e)));
                    }}
                  >
                    {c.saveCurrent}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button type="submit" variant="ink" size="sm" disabled={reply.isPending || !draft.trim()}>
                <Send aria-hidden /> {c.send}
              </Button>
            </div>
          </form>
        )}
      </Panel>
      <ContactPanel detail={d} onChanged={refresh} />
    </>
  );
}

function TemplateForm({ id, onSent }: { id: string; onSent: () => void }) {
  const { t } = useI18n();
  const c = t.admin.crmPage;
  const fid = useId();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState('ar');
  const [params, setParams] = useState('');
  const send = useMutation({
    mutationFn: () => crmApi.template(id, { name: name.trim(), language: language.trim(), params: params.split('|').map((p) => p.trim()).filter(Boolean) }),
    onSuccess: () => (setParams(''), onSent(), toast.success(c.templateSent)),
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <form className="flex flex-col gap-2 border-t border-border p-3" onSubmit={(e) => (e.preventDefault(), name.trim() && send.mutate())}>
      <p className="text-[13px] text-muted-foreground">{c.windowClosed}</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_100px]">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${fid}-n`}>{c.templateName}</Label>
          <Input id={`${fid}-n`} dir="ltr" placeholder="follow_up" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${fid}-l`}>{c.templateLang}</Label>
          <Input id={`${fid}-l`} dir="ltr" value={language} onChange={(e) => setLanguage(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${fid}-p`}>{c.templateParams}</Label>
        <Input id={`${fid}-p`} placeholder="Sara | Excel" value={params} onChange={(e) => setParams(e.target.value)} />
      </div>
      <Button type="submit" variant="ink" size="sm" className="self-end" disabled={send.isPending || !name.trim()}>
        {c.sendTemplate}
      </Button>
    </form>
  );
}

function ContactPanel({ detail, onChanged }: { detail: CrmConversationDetail; onChanged: () => void }) {
  const { t, f } = useI18n();
  const c = t.admin.crmPage;
  const k = detail.contact;
  const id = useId();
  const [name, setName] = useState(k.name);
  const [email, setEmail] = useState(k.email ?? '');
  const [phone, setPhone] = useState(k.phone ?? '');
  const [note, setNote] = useState('');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reseed when switching conversations
    setName(k.name);
    setEmail(k.email ?? '');
    setPhone(k.phone ?? '');
  }, [k.id, k.name, k.email, k.phone]);
  const save = useMutation({ mutationFn: (p: Parameters<typeof crmApi.updateContact>[1]) => crmApi.updateContact(k.id, p), onSuccess: () => (onChanged(), toast.success(c.saved2)), onError: (e) => toast.error(errText(e)) });
  const addNote = useMutation({ mutationFn: () => crmApi.addNote(k.id, note.trim()), onSuccess: () => (setNote(''), onChanged()), onError: (e) => toast.error(errText(e)) });

  return (
    <Panel className="gap-3 p-3">
      <h2 className="font-semibold">{c.contact}</h2>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-stage`}>{c.stage}</Label>
        <Select value={k.stage} onValueChange={(v) => save.mutate({ stage: v as CrmStageName })}>
          <SelectTrigger id={`${id}-stage`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CRM_STAGES.map((s) => (
              <SelectItem key={s} value={s}>
                {c.stages[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <form className="flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), save.mutate({ name: name.trim(), email: email.trim() || null, phone: phone.trim() || null }))}>
        <Label htmlFor={`${id}-name`}>{c.name}</Label>
        <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
        <Label htmlFor={`${id}-email`}>{c.email}</Label>
        <Input id={`${id}-email`} type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Label htmlFor={`${id}-phone`}>{c.phone}</Label>
        <Input id={`${id}-phone`} dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <Button type="submit" size="sm" variant="secondary" className="self-start" disabled={save.isPending}>
          {t.common.save}
        </Button>
      </form>
      <dl className="grid grid-cols-2 gap-2 border-t border-border pt-3 text-[13px]">
        <dt className="text-muted-foreground">{c.account}</dt>
        <dd>{k.userName ?? '—'}</dd>
        <dt className="text-muted-foreground">{c.source}</dt>
        <dd className="truncate" dir="ltr">
          {k.source || '—'}
        </dd>
        <dt className="text-muted-foreground">{c.score}</dt>
        <dd>{f.number(k.score)}</dd>
        <dt className="text-muted-foreground">{c.since}</dt>
        <dd>{f.dateLong(k.createdAt)}</dd>
      </dl>
      <div className="flex flex-col gap-2 border-t border-border pt-3">
        <h3 className="text-sm font-medium">{c.notes}</h3>
        <form className="flex flex-col gap-1.5" onSubmit={(e) => (e.preventDefault(), note.trim() && addNote.mutate())}>
          <Label htmlFor={`${id}-note`} className="sr-only">
            {c.addNote}
          </Label>
          <Textarea id={`${id}-note`} rows={2} placeholder={c.addNote} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" size="xs" variant="ghost" className="self-end" disabled={!note.trim()}>
            {c.addNote}
          </Button>
        </form>
        <ul className="flex flex-col gap-2">
          {detail.notes.map((n) => (
            <li key={n.id} className="rounded-lg bg-muted p-2 text-[13px]">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {n.authorName} · {f.dateLong(n.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
