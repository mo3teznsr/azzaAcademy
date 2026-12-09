'use client';

import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AI_PROVIDER_BASE_URLS, AI_PROVIDERS, AI_TASKS, type AiAdminView, type AiAssignmentView, type AiCredentialView, type AiProvider, type AiTask } from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Chip } from '@/components/brand/status-chip';
import { PageTitle, Panel, SectionHeader } from '@/components/brand/section';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/brand/states';
import { aiAdminApi, ApiError } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { useMoney } from '@/lib/money';

const AI_KEY = ['admin', 'ai'] as const;
const NONE = '__none';

function useAiError() {
  const { t } = useI18n();
  return (e: unknown) => {
    const codes = t.admin.aiPage.errors as Record<string, string>;
    if (e instanceof ApiError && e.code in codes) {
      // The provider's own reason (rate limit, bad key, unknown model) is what an admin needs to act on.
      const detail = (e.details as { detail?: unknown } | undefined)?.detail;
      return typeof detail === 'string' ? `${codes[e.code]} ${detail}` : codes[e.code]!;
    }
    return e instanceof Error ? e.message : String(e);
  };
}

function useAiView() {
  return useQuery({ queryKey: AI_KEY, queryFn: aiAdminApi.view });
}

/** Admin › AI: provider keys, the model per task, limits, this month's usage and a playground. */
export function AdminAi() {
  const { t } = useI18n();
  const p = t.admin.aiPage;
  const q = useAiView();
  return (
    <>
      <PageTitle kicker={p.kicker} title={p.title} />
      {q.isPending ? (
        <LoadingBlock rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-2">
          {!q.data.encryptionReady && (
            <p role="alert" className="rounded-xl border border-danger-line bg-danger-bg p-4 text-sm text-danger-fg xl:col-span-2">
              {p.noEncryption}
            </p>
          )}
          <KeysCard view={q.data} />
          <TasksCard view={q.data} />
          <LimitsCard view={q.data} />
          <UsageCard view={q.data} />
          <PlaygroundCard view={q.data} />
        </div>
      )}
    </>
  );
}

// ───────────── Keys ─────────────

function KeysCard({ view }: { view: AiAdminView }) {
  const { t, fill } = useI18n();
  const k = t.admin.aiPage.keys;
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<AiCredentialView | null>(null);
  const [removing, setRemoving] = useState<AiCredentialView | null>(null);
  const qc = useQueryClient();
  const errorText = useAiError();
  const refresh = () => qc.invalidateQueries({ queryKey: AI_KEY });

  const toggle = useMutation({
    mutationFn: (c: AiCredentialView) => aiAdminApi.updateCredential(c.id, { enabled: !c.enabled }),
    onSuccess: () => (void refresh(), toast.success(k.saved)),
    onError: (e) => toast.error(errorText(e)),
  });
  const test = useMutation({
    mutationFn: (c: AiCredentialView) => aiAdminApi.testCredential(c.id),
    onSuccess: (r) => {
      void refresh();
      if (r.ok) toast.success(fill(k.testOk, { n: String(r.models ?? 0) }));
      else toast.error(r.error ?? k.failed);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (c: AiCredentialView) => aiAdminApi.deleteCredential(c.id),
    onSuccess: () => (setRemoving(null), void refresh(), toast.success(k.removed)),
    onError: (e) => (setRemoving(null), toast.error(errorText(e))),
  });

  return (
    <Panel className="xl:col-span-2">
      <SectionHeader
        title={k.title}
        size="sm"
        aside={
          <Button size="sm" variant="ink" onClick={() => setAdding(true)} disabled={!view.encryptionReady}>
            <Plus aria-hidden /> {k.add}
          </Button>
        }
      />
      <p className="text-sm text-muted-foreground">{k.intro}</p>
      {view.credentials.length === 0 ? (
        <EmptyState title={k.empty} body={k.emptyBody} />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{k.label}</TableHead>
                <TableHead>{k.apiKey}</TableHead>
                <TableHead>{k.status}</TableHead>
                <TableHead>{k.on}</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.credentials.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-[13px] text-muted-foreground">{t.admin.aiPage.providers[c.provider]}</div>
                  </TableCell>
                  <TableCell className="font-mono text-xs" dir="ltr">
                    {fill(k.ending, { last4: c.keyLast4 })}
                  </TableCell>
                  <TableCell>
                    {c.lastTestOk === true ? (
                      <Chip tone="sage">{k.works}</Chip>
                    ) : c.lastTestOk === false ? (
                      <span className="flex flex-col gap-1">
                        <Chip tone="danger">{k.failed}</Chip>
                        {c.lastTestError && <span className="max-w-64 truncate text-[12px] text-muted-foreground" title={c.lastTestError} dir="ltr">{c.lastTestError}</span>}
                      </span>
                    ) : (
                      <Chip>{k.untested}</Chip>
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch checked={c.enabled} disabled={toggle.isPending} onCheckedChange={() => toggle.mutate(c)} aria-label={`${k.on}: ${c.label}`} />
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={fill(k.actions, { name: c.label })}>
                          <MoreHorizontal aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem disabled={test.isPending} onSelect={() => test.mutate(c)}>
                          {k.test}
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={!view.encryptionReady} onSelect={() => setReplacing(c)}>
                          {k.replace}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(c)}>
                          {k.remove}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <AddKeyDialog open={adding} onOpenChange={setAdding} />
      <ReplaceKeyDialog credential={replacing} onClose={() => setReplacing(null)} />
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{fill(k.removeTitle, { name: removing?.label ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{k.removeBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={(e) => (e.preventDefault(), removing && remove.mutate(removing))}>
              {k.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}

function AddKeyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, fill } = useI18n();
  const k = t.admin.aiPage.keys;
  const id = useId();
  const qc = useQueryClient();
  const errorText = useAiError();
  const [provider, setProvider] = useState<AiProvider>('OPENROUTER');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [tried, setTried] = useState(false);
  const reset = () => (setProvider('OPENROUTER'), setLabel(''), setApiKey(''), setBaseUrl(''), setTried(false));
  const save = useMutation({
    mutationFn: () => aiAdminApi.createCredential({ provider, label: label.trim(), apiKey: apiKey.trim(), baseUrl: baseUrl.trim() || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: AI_KEY });
      toast.success(k.created);
      reset();
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const urlMissing = provider === 'CUSTOM' && !baseUrl.trim();
  const invalid = !label.trim() || apiKey.trim().length < 8 || urlMissing;
  const defaultUrl = AI_PROVIDER_BASE_URLS[provider];
  return (
    <Dialog open={open} onOpenChange={(o) => (o || reset(), onOpenChange(o))}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{k.add}</DialogTitle>
        </DialogHeader>
        <form
          id={id}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (!invalid) save.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-provider`}>{k.provider}</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as AiProvider)}>
              <SelectTrigger id={`${id}-provider`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AI_PROVIDERS.map((pr) => (
                  <SelectItem key={pr} value={pr}>
                    {t.admin.aiPage.providers[pr]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-label`}>{k.label}</Label>
            <Input id={`${id}-label`} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} aria-invalid={(tried && !label.trim()) || undefined} aria-describedby={`${id}-label-hint`} />
            <span id={`${id}-label-hint`} className="text-[13px] text-muted-foreground">
              {k.labelHint}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-key`}>{k.apiKey}</Label>
            <Input id={`${id}-key`} type="password" autoComplete="off" spellCheck={false} dir="ltr" value={apiKey} onChange={(e) => setApiKey(e.target.value)} aria-invalid={(tried && apiKey.trim().length < 8) || undefined} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-url`}>{k.baseUrl}</Label>
            <Input id={`${id}-url`} type="url" dir="ltr" placeholder={defaultUrl ?? 'https://'} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-invalid={(tried && urlMissing) || undefined} aria-describedby={`${id}-url-hint`} />
            <span id={`${id}-url-hint`} className={tried && urlMissing ? 'text-[13px] text-destructive' : 'text-[13px] text-muted-foreground'}>
              {defaultUrl ? fill(k.baseUrlHint, { url: defaultUrl }) : k.baseUrlRequired}
            </span>
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form={id} variant="ink" disabled={save.isPending}>
            {save.isPending ? t.common.saving : k.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReplaceKeyDialog({ credential, onClose }: { credential: AiCredentialView | null; onClose: () => void }) {
  const { t } = useI18n();
  const k = t.admin.aiPage.keys;
  const id = useId();
  const qc = useQueryClient();
  const errorText = useAiError();
  const [apiKey, setApiKey] = useState('');
  const save = useMutation({
    mutationFn: () => aiAdminApi.updateCredential(credential!.id, { apiKey: apiKey.trim() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: AI_KEY });
      toast.success(k.saved);
      setApiKey('');
      onClose();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Dialog open={!!credential} onOpenChange={(o) => !o && (setApiKey(''), onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {k.replace} · {credential?.label}
          </DialogTitle>
        </DialogHeader>
        <form id={id} onSubmit={(e) => (e.preventDefault(), apiKey.trim().length >= 8 && save.mutate())} className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-key`}>{k.newKey}</Label>
          <Input id={`${id}-key`} type="password" autoComplete="off" spellCheck={false} dir="ltr" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form={id} variant="ink" disabled={save.isPending || apiKey.trim().length < 8}>
            {save.isPending ? t.common.saving : k.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Tasks ─────────────

function TasksCard({ view }: { view: AiAdminView }) {
  const { t } = useI18n();
  const s = t.admin.aiPage.tasks;
  return (
    <Panel className="xl:col-span-2">
      <SectionHeader title={s.title} size="sm" />
      <p className="text-sm text-muted-foreground">{s.intro}</p>
      {view.credentials.length === 0 ? (
        <p className="text-sm text-muted-foreground">{s.needKey}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {AI_TASKS.map((task) => (
            <TaskRow key={task} task={task} credentials={view.credentials} saved={view.assignments.find((a) => a.task === task) ?? null} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

type TaskDraft = { credentialId: string; model: string; fallbackCredentialId: string; fallbackModel: string; inputPrice: string; outputPrice: string };
const draftOf = (a: AiAssignmentView | null): TaskDraft => ({
  credentialId: a?.credentialId ?? '',
  model: a?.model ?? '',
  fallbackCredentialId: a?.fallbackCredentialId ?? NONE,
  fallbackModel: a?.fallbackModel ?? '',
  inputPrice: String(a?.inputPriceFilsPerM ?? 0),
  outputPrice: String(a?.outputPriceFilsPerM ?? 0),
});

function useModels(credentialId: string) {
  return useQuery({ queryKey: [...AI_KEY, 'models', credentialId], queryFn: () => aiAdminApi.models(credentialId), enabled: !!credentialId && credentialId !== NONE, staleTime: 10 * 60_000, retry: false });
}

function TaskRow({ task, credentials, saved }: { task: AiTask; credentials: AiCredentialView[]; saved: AiAssignmentView | null }) {
  const { t, fill } = useI18n();
  const s = t.admin.aiPage.tasks;
  const id = useId();
  const qc = useQueryClient();
  const errorText = useAiError();
  const [d, setD] = useState<TaskDraft>(() => draftOf(saved));
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reseed when the saved assignment changes
    setD(draftOf(saved));
  }, [saved]);
  const primaryModels = useModels(d.credentialId);
  const backupModels = useModels(d.fallbackCredentialId);
  const name = s.names[task];
  const hasBackup = d.fallbackCredentialId !== NONE;
  const price = (v: string) => (/^\d+$/.test(v) ? Number(v) : NaN);
  const complete = !!d.credentialId && !!d.model.trim() && (!hasBackup || !!d.fallbackModel.trim()) && Number.isFinite(price(d.inputPrice)) && Number.isFinite(price(d.outputPrice));

  const save = useMutation({
    mutationFn: () =>
      aiAdminApi.assign(task, {
        credentialId: d.credentialId,
        model: d.model.trim(),
        fallbackCredentialId: hasBackup ? d.fallbackCredentialId : null,
        fallbackModel: hasBackup ? d.fallbackModel.trim() : null,
        inputPriceFilsPerM: price(d.inputPrice),
        outputPriceFilsPerM: price(d.outputPrice),
      }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: AI_KEY }), toast.success(fill(s.saved, { task: name }))),
    onError: (e) => toast.error(errorText(e)),
  });
  const clear = useMutation({
    mutationFn: () => aiAdminApi.unassign(task),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: AI_KEY }), toast.success(fill(s.cleared, { task: name }))),
    onError: (e) => toast.error(errorText(e)),
  });

  const keySelect = (value: string, onChange: (v: string) => void, idSuffix: string, allowNone: boolean) => (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger id={`${id}-${idSuffix}`} className="w-full">
        <SelectValue placeholder={s.notSet} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NONE}>{s.none}</SelectItem>}
        {credentials.map((c) => (
          <SelectItem key={c.id} value={c.id} disabled={!c.enabled}>
            {c.label} · {t.admin.aiPage.providers[c.provider]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const modelInput = (value: string, onChange: (v: string) => void, idSuffix: string, models: ReturnType<typeof useModels>, disabled: boolean) => (
    <>
      <Input id={`${id}-${idSuffix}`} dir="ltr" list={`${id}-${idSuffix}-list`} placeholder={s.modelPlaceholder} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-${idSuffix}-note`} />
      <datalist id={`${id}-${idSuffix}-list`}>
        {(models.data ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {m.name ?? m.id}
          </option>
        ))}
      </datalist>
      <span id={`${id}-${idSuffix}-note`} className="min-h-4 text-[12px] text-muted-foreground">
        {models.isFetching ? s.loadingModels : models.isError ? s.modelsFailed : ''}
      </span>
    </>
  );

  return (
    <li className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="font-semibold">{name}</h3>
          <p className="text-[13px] text-muted-foreground">{s.hints[task]}</p>
        </div>
        {saved ? <Chip tone="sage">{saved.model}</Chip> : <Chip>{s.notSet}</Chip>}
      </div>
      <form
        className="grid gap-4 md:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!complete) return toast.error(s.incomplete);
          save.mutate();
        }}
      >
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-key`}>{s.key}</Label>
          {keySelect(d.credentialId, (v) => setD((x) => ({ ...x, credentialId: v })), 'key', false)}
          <Label htmlFor={`${id}-model`} className="mt-2">
            {s.model}
          </Label>
          {modelInput(d.model, (v) => setD((x) => ({ ...x, model: v })), 'model', primaryModels, !d.credentialId)}
        </fieldset>
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${id}-backup`}>{s.backup}</Label>
          {keySelect(d.fallbackCredentialId, (v) => setD((x) => ({ ...x, fallbackCredentialId: v, fallbackModel: v === NONE ? '' : x.fallbackModel })), 'backup', true)}
          <Label htmlFor={`${id}-backup-model`} className="mt-2">
            {s.model}
          </Label>
          {modelInput(d.fallbackModel, (v) => setD((x) => ({ ...x, fallbackModel: v })), 'backup-model', backupModels, !hasBackup)}
        </fieldset>
        <fieldset className="flex flex-col gap-1.5 md:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">{s.prices}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['inputPrice', 'outputPrice'] as const).map((key) => (
              <div key={key} className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-${key}`} className="text-[13px] text-muted-foreground">
                  {key === 'inputPrice' ? s.inputPrice : s.outputPrice}
                </Label>
                <InputGroup dir="ltr">
                  <InputGroupInput id={`${id}-${key}`} type="number" inputMode="numeric" min={0} step={1} value={d[key]} onChange={(e) => setD((x) => ({ ...x, [key]: e.target.value }))} />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{s.filsUnit}</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
              </div>
            ))}
          </div>
        </fieldset>
        <div className="flex gap-2 md:col-span-2">
          <Button type="submit" variant="ink" size="sm" disabled={save.isPending}>
            {save.isPending ? t.common.saving : s.save}
          </Button>
          {saved && (
            <Button type="button" variant="ghost" size="sm" disabled={clear.isPending} onClick={() => clear.mutate()}>
              {s.clear}
            </Button>
          )}
        </div>
      </form>
    </li>
  );
}

// ───────────── Limits & usage ─────────────

function LimitsCard({ view }: { view: AiAdminView }) {
  const { t } = useI18n();
  const l = t.admin.aiPage.limits;
  const id = useId();
  const qc = useQueryClient();
  const errorText = useAiError();
  const toAed = (fils: number | null) => (fils === null ? '' : String(fils / 100));
  const [budget, setBudget] = useState(toAed(view.limits.monthlyBudgetFils));
  const [daily, setDaily] = useState(view.limits.userDailyRequests === null ? '' : String(view.limits.userDailyRequests));
  const [tried, setTried] = useState(false);
  const budgetBad = budget.trim() !== '' && !/^\d+(\.\d{1,2})?$/.test(budget.trim());
  const dailyBad = daily.trim() !== '' && (!/^\d+$/.test(daily.trim()) || Number(daily) < 1);
  const save = useMutation({
    mutationFn: () => aiAdminApi.saveLimits({ monthlyBudgetFils: budget.trim() === '' ? null : Math.round(Number(budget) * 100), userDailyRequests: daily.trim() === '' ? null : Number(daily) }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: AI_KEY }), toast.success(l.saved)),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Panel>
      <SectionHeader title={l.title} size="sm" />
      <p className="text-sm text-muted-foreground">{l.intro}</p>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!budgetBad && !dailyBad) save.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-budget`}>{l.budget}</Label>
          <InputGroup dir="ltr">
            <InputGroupInput id={`${id}-budget`} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} aria-invalid={(tried && budgetBad) || undefined} aria-describedby={`${id}-budget-note`} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{l.budgetUnit}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          <span id={`${id}-budget-note`} className="text-[13px] text-muted-foreground">
            {l.budgetNote}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-daily`}>{l.daily}</Label>
          <InputGroup dir="ltr">
            <InputGroupInput id={`${id}-daily`} inputMode="numeric" value={daily} onChange={(e) => setDaily(e.target.value)} aria-invalid={(tried && dailyBad) || undefined} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{l.dailyUnit}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </div>
        {tried && (budgetBad || dailyBad) && (
          <span role="alert" className="text-[13px] text-destructive">
            {l.invalid}
          </span>
        )}
        <Button type="submit" variant="ink" className="self-start" disabled={save.isPending}>
          {save.isPending ? t.common.saving : l.save}
        </Button>
      </form>
    </Panel>
  );
}

function UsageCard({ view }: { view: AiAdminView }) {
  const { t, f, fill } = useI18n();
  const money = useMoney();
  const u = t.admin.aiPage.usage;
  const usage = view.usage;
  return (
    <Panel>
      <SectionHeader title={u.title} size="sm" />
      {usage.monthRequests === 0 ? (
        <p className="text-sm text-muted-foreground">{u.none}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4">
            <div>
              <dt className="text-[13px] text-muted-foreground">{u.spent}</dt>
              <dd className="font-display text-3xl font-extrabold tabular-nums">{money.aed(usage.monthCostFils)}</dd>
              {view.limits.monthlyBudgetFils !== null && <dd className="text-[13px] text-muted-foreground tabular-nums">/ {money.aed(view.limits.monthlyBudgetFils)}</dd>}
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">{u.requests}</dt>
              <dd className="font-display text-3xl font-extrabold tabular-nums">{f.number(usage.monthRequests)}</dd>
              {usage.monthFailed > 0 && <dd className="text-[13px] text-danger-fg">{fill(u.failed, { n: f.number(usage.monthFailed) })}</dd>}
            </div>
            <div className="col-span-2">
              <dt className="text-[13px] text-muted-foreground">{u.tokens}</dt>
              <dd className="tabular-nums">{fill(u.tokensValue, { in: f.number(usage.monthInputTokens), out: f.number(usage.monthOutputTokens) })}</dd>
            </div>
          </dl>
          {usage.byTask.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <h3 className="text-sm font-medium">{u.byTask}</h3>
              <ul className="flex flex-col gap-1.5 text-sm">
                {usage.byTask.map((r) => (
                  <li key={r.task} className="flex justify-between gap-3">
                    <span>{t.admin.aiPage.tasks.names[r.task]}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {f.number(r.requests)} · {money.aed(r.costFils)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

// ───────────── Playground ─────────────

function PlaygroundCard({ view }: { view: AiAdminView }) {
  const { t, f, fill } = useI18n();
  const money = useMoney();
  const p = t.admin.aiPage.playground;
  const id = useId();
  const qc = useQueryClient();
  const errorText = useAiError();
  const configured = view.assignments.map((a) => a.task);
  const [task, setTask] = useState<AiTask>(configured[0] ?? 'CHAT');
  const [prompt, setPrompt] = useState('');
  const run = useMutation({
    mutationFn: () => aiAdminApi.playground({ task, prompt: prompt.trim() }),
    onSettled: () => qc.invalidateQueries({ queryKey: AI_KEY }),
    onError: (e) => toast.error(errorText(e)),
  });
  const r = run.data;
  return (
    <Panel className="xl:col-span-2">
      <SectionHeader title={p.title} size="sm" />
      <p className="text-sm text-muted-foreground">{p.intro}</p>
      <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), prompt.trim() && run.mutate())}>
        <div className="flex flex-col gap-1.5 sm:max-w-80">
          <Label htmlFor={`${id}-task`}>{p.task}</Label>
          <Select value={task} onValueChange={(v) => setTask(v as AiTask)}>
            <SelectTrigger id={`${id}-task`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AI_TASKS.map((tk) => (
                <SelectItem key={tk} value={tk}>
                  {t.admin.aiPage.tasks.names[tk]}
                  {!configured.includes(tk) && ` · ${t.admin.aiPage.tasks.notSet}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-prompt`}>{p.prompt}</Label>
          <Textarea id={`${id}-prompt`} rows={3} maxLength={4000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </div>
        <Button type="submit" variant="ink" className="self-start" disabled={run.isPending || !prompt.trim()}>
          {run.isPending ? p.running : p.run}
        </Button>
      </form>
      {r && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-4" aria-live="polite">
          {r.text !== null ? <p className="whitespace-pre-wrap text-sm">{r.text}</p> : <p className="text-sm">{fill(p.vector, { n: f.number(r.dimensions ?? 0) })}</p>}
          <p className="text-[12px] text-muted-foreground" dir="ltr">
            {fill(p.meta, { provider: t.admin.aiPage.providers[r.provider], model: r.model, ms: f.number(r.durationMs), cost: money.aed(r.costFils) })}
          </p>
          {r.usedFallback && <Chip tone="sun">{p.backupUsed}</Chip>}
        </div>
      )}
    </Panel>
  );
}
