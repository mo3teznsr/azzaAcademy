'use client';

import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { CRM_AGENT_MODES, CRM_CHANNELS, type CrmAgentMode, type CrmAgentSettingsView, type CrmConversationDetail } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Chip } from '@/components/brand/status-chip';
import { ErrorState, LoadingBlock } from '@/components/brand/states';
import { ApiError, crmApi } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';

const KEY = ['admin', 'crm'] as const;
const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
const list = (s: string) => [...new Set(s.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean))];

/** Admin › Inbox › AI agent: per-channel mode, guidance, approved coupons and hand-off words. */
export function CrmAgentSheet() {
  const { t, dir } = useI18n();
  const a = t.admin.crmPage.ai;
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: [...KEY, 'agent'], queryFn: crmApi.agent, enabled: open });
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="secondary" size="sm">
          <Bot aria-hidden /> {a.button}
        </Button>
      </SheetTrigger>
      <SheetContent side={dir === 'rtl' ? 'left' : 'right'} className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border p-4">
          <SheetTitle>{a.title}</SheetTitle>
          <SheetDescription>{a.intro}</SheetDescription>
        </SheetHeader>
        {q.isPending ? (
          <div className="p-4">
            <LoadingBlock rows={4} />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <AgentForm key={q.dataUpdatedAt} initial={q.data} onSaved={() => setOpen(false)} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function AgentForm({ initial, onSaved }: { initial: CrmAgentSettingsView & { configured: boolean }; onSaved: () => void }) {
  const { t, fill } = useI18n();
  const a = t.admin.crmPage.ai;
  const ch = t.admin.crmPage.channels;
  const qc = useQueryClient();
  const id = useId();
  const [modes, setModes] = useState(initial.modes);
  const [instructions, setInstructions] = useState(initial.instructions);
  const [coupons, setCoupons] = useState(initial.allowedCoupons.join(', '));
  const [keywords, setKeywords] = useState(initial.handoffKeywords.join(', '));
  const [maxPerHour, setMaxPerHour] = useState(String(initial.maxRepliesPerHour));
  const save = useMutation({
    mutationFn: () => crmApi.saveAgent({ modes, instructions, allowedCoupons: list(coupons), handoffKeywords: list(keywords), maxRepliesPerHour: Math.min(60, Math.max(1, Number(maxPerHour) || 8)) }),
    onSuccess: () => {
      toast.success(a.saved);
      void qc.invalidateQueries({ queryKey: KEY });
      onSaved();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
          <form className="flex flex-col gap-5 p-4" onSubmit={(e) => (e.preventDefault(), save.mutate())}>
            {!initial.configured && <p className="rounded-lg bg-peach/40 p-3 text-sm">{a.noModel}</p>}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold">{a.modesTitle}</legend>
              {CRM_CHANNELS.map((c) => (
                <div key={c} className="flex items-center justify-between gap-3">
                  <Label htmlFor={`${id}-${c}`}>{ch[c]}</Label>
                  <Select value={modes[c]} onValueChange={(v) => setModes((m) => ({ ...m, [c]: v as CrmAgentMode }))}>
                    <SelectTrigger id={`${id}-${c}`} className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CRM_AGENT_MODES.map((m) => (
                        <SelectItem key={m} value={m}>
                          {a.modes[m]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">{a.modesHint}</p>
            </fieldset>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-ins`}>{a.instructions}</Label>
              <Textarea id={`${id}-ins`} rows={5} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              <p className="text-xs text-muted-foreground">{a.instructionsHint}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-cp`}>{a.coupons}</Label>
              <Input id={`${id}-cp`} dir="ltr" value={coupons} onChange={(e) => setCoupons(e.target.value)} placeholder="WELCOME10" />
              <p className="text-xs text-muted-foreground">{a.couponsHint}</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-kw`}>{a.keywords}</Label>
              <Input id={`${id}-kw`} value={keywords} onChange={(e) => setKeywords(e.target.value)} />
              <p className="text-xs text-muted-foreground">{fill(a.keywordsHint, { words: initial.builtInHandoffKeywords.join('، ') })}</p>
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={`${id}-max`}>{a.maxPerHour}</Label>
              <Input id={`${id}-max`} type="number" min={1} max={60} className="w-20" value={maxPerHour} onChange={(e) => setMaxPerHour(e.target.value)} />
            </div>
            <Button type="submit" disabled={save.isPending}>
              {a.save}
            </Button>
          </form>
  );
}

/** Thread header: the agent's state in this conversation, with pause / resume. */
export function CrmAgentControls({ detail, onChanged }: { detail: CrmConversationDetail; onChanged: () => void }) {
  const { t, fill } = useI18n();
  const a = t.admin.crmPage.ai;
  const conv = detail.conversation;
  const toggle = useMutation({ mutationFn: () => (conv.aiPaused ? crmApi.aiResume(conv.id) : crmApi.aiPause(conv.id)), onSuccess: onChanged, onError: (e) => toast.error(errText(e)) });
  return (
    <>
      {conv.aiPaused && <Chip tone={conv.handoffReason ? 'peach' : 'dashed'}>{conv.handoffReason ? fill(a.handedOff, { reason: conv.handoffReason }) : a.paused}</Chip>}
      <Button size="sm" variant="ghost" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
        <Bot aria-hidden /> {conv.aiPaused ? a.resume : a.pause}
      </Button>
    </>
  );
}

/** Composer helper: show the agent's draft, or ask for one now. */
export function CrmAgentSuggestion({ detail, onUse, onChanged }: { detail: CrmConversationDetail; onUse: (text: string) => void; onChanged: () => void }) {
  const { t } = useI18n();
  const a = t.admin.crmPage.ai;
  const conv = detail.conversation;
  const [hidden, setHidden] = useState<string | null>(null);
  const draft = useMutation({
    mutationFn: () => crmApi.aiDraft(conv.id),
    onSuccess: (r) => {
      if (r.action !== 'drafted') toast.message(a.noDraft);
      setHidden(null);
      onChanged();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const showDraft = conv.aiDraft && conv.aiDraft !== hidden;
  return (
    <div className="flex flex-col gap-2">
      {showDraft && (
        <div className="rounded-xl border border-sky bg-sky/20 p-3 text-sm">
          <div className="mb-1 flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <Sparkles className="size-3.5" aria-hidden /> {a.suggestion}
          </div>
          <p className="whitespace-pre-wrap">{conv.aiDraft}</p>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" onClick={() => (onUse(conv.aiDraft!), setHidden(conv.aiDraft))}>
              {a.use}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setHidden(conv.aiDraft)}>
              {a.dismiss}
            </Button>
          </div>
        </div>
      )}
      <Button type="button" size="sm" variant="ghost" className="self-start" disabled={draft.isPending} onClick={() => draft.mutate()}>
        <Sparkles aria-hidden /> {draft.isPending ? a.drafting : a.draft}
      </Button>
    </div>
  );
}
