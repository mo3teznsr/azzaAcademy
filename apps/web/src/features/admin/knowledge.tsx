'use client';

import Link from 'next/link';
import { useDeferredValue, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, MoreHorizontal, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import {
  KNOWLEDGE_KINDS,
  KNOWLEDGE_STATUSES,
  KNOWLEDGE_VISIBILITIES,
  type KnowledgeKind,
  type KnowledgeSearchResult,
  type KnowledgeSourceView,
  type KnowledgeStatus,
  type KnowledgeVisibility,
} from '@azza/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Chip, type ChipTone } from '@/components/brand/status-chip';
import { PageTitle, Panel, SectionHeader } from '@/components/brand/section';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/brand/states';
import { coursesApi, knowledgeAdminApi } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';

const KEY = ['admin', 'knowledge'] as const;
const ALL = '__all';
const STATUS_TONE: Record<KnowledgeStatus, ChipTone> = { PENDING: 'outline', PROCESSING: 'sky', READY: 'sage', FAILED: 'danger' };

function useCourses() {
  return useQuery({ queryKey: ['admin', 'knowledge', 'courses'], queryFn: () => coursesApi.list({ pageSize: 100 }), staleTime: 5 * 60_000 });
}

/** Admin › Knowledge base: indexing status, sources, articles and documents, and a search tester. */
export function AdminKnowledge() {
  const { t } = useI18n();
  const p = t.admin.knowledgePage;
  return (
    <>
      <PageTitle kicker={p.kicker} title={p.title} />
      <p className="max-w-3xl text-muted-foreground">{p.intro}</p>
      <div className="grid items-start gap-5">
        <OverviewCard />
        <SourcesCard />
        <SearchCard />
      </div>
    </>
  );
}

// ───────────── Overview ─────────────

function OverviewCard() {
  const { t, f, fill } = useI18n();
  const p = t.admin.knowledgePage;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...KEY, 'overview'], queryFn: knowledgeAdminApi.overview, refetchInterval: 15_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const sync = useMutation({
    mutationFn: knowledgeAdminApi.sync,
    onSuccess: (r) => (void refresh(), toast.success(fill(p.synced, { queued: f.number(r.queued), removed: f.number(r.removed) }))),
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  const reindex = useMutation({
    mutationFn: knowledgeAdminApi.reindexAll,
    onSuccess: (r) => (void refresh(), toast.success(fill(p.reindexQueued, { n: f.number(r.queued) }))),
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  if (q.isPending) return <LoadingBlock rows={1} height={120} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  return (
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <dl className="grid flex-1 grid-cols-2 gap-x-8 gap-y-4 md:grid-cols-4">
          {KNOWLEDGE_STATUSES.map((s) => (
            <div key={s}>
              <dt className="text-[13px] text-muted-foreground">{p.status[s]}</dt>
              <dd className={`font-display text-3xl font-extrabold tabular-nums ${s === 'FAILED' && o.byStatus.FAILED ? 'text-danger-fg' : ''}`}>{f.number(o.byStatus[s])}</dd>
            </div>
          ))}
        </dl>
        <div className="flex gap-2">
          <Button variant="ink" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
            {sync.isPending ? p.syncing : p.sync}
          </Button>
          <Button variant="outline" size="sm" disabled={reindex.isPending} onClick={() => reindex.mutate()}>
            {p.reindexAll}
          </Button>
        </div>
      </div>
      <dl className="grid gap-4 border-t border-border pt-4 text-sm md:grid-cols-3">
        <div>
          <dt className="text-[13px] text-muted-foreground">{p.stats.chunks}</dt>
          <dd className="tabular-nums">
            {f.number(o.chunks)} · {fill(p.stats.embedded, { n: f.number(o.embeddedChunks) })}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted-foreground">{p.stats.search}</dt>
          <dd>
            {o.embeddingModel ? (
              <>
                {p.stats.hybrid} · <span className="font-mono text-xs" dir="ltr">{o.embeddingModel}</span>
              </>
            ) : (
              <>
                {p.stats.keywordOnly}.{' '}
                <Link href="/admin/ai" className="link-sun">
                  {p.stats.keywordHint}
                </Link>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-muted-foreground">{p.stats.converter}</dt>
          <dd>{o.converter === 'markitdown' ? p.stats.markitdown : `${p.stats.plainText}. ${p.stats.plainTextHint}`}</dd>
        </div>
      </dl>
    </Panel>
  );
}

// ───────────── Sources ─────────────

function SourcesCard() {
  const { t, f, fill } = useI18n();
  const p = t.admin.knowledgePage;
  const tb = p.table;
  const qc = useQueryClient();
  const [kind, setKind] = useState<KnowledgeKind | typeof ALL>(ALL);
  const [status, setStatus] = useState<KnowledgeStatus | typeof ALL>(ALL);
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDeferredValue(text);
  const params = { kind: kind === ALL ? undefined : kind, status: status === ALL ? undefined : status, q: dq.trim() || undefined, page };
  const q = useQuery({ queryKey: [...KEY, 'sources', params], queryFn: () => knowledgeAdminApi.sources(params), refetchInterval: 15_000 });
  const [adding, setAdding] = useState<'article' | 'file' | null>(null);
  const [editing, setEditing] = useState<KnowledgeSourceView | null>(null);
  const [removing, setRemoving] = useState<KnowledgeSourceView | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
  const reindex = useMutation({ mutationFn: (s: KnowledgeSourceView) => knowledgeAdminApi.reindex(s.id), onSuccess: (r) => (void refresh(), toast.success(fill(p.reindexQueued, { n: f.number(r.queued) }))), onError: err });
  const remove = useMutation({ mutationFn: (s: KnowledgeSourceView) => knowledgeAdminApi.remove(s.id), onSuccess: () => (setRemoving(null), void refresh(), toast.success(tb.removed)), onError: (e) => (setRemoving(null), err(e)) });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const own = (s: KnowledgeSourceView) => s.kind === 'ARTICLE' || s.kind === 'FILE';

  return (
    <Panel>
      <SectionHeader
        title={tb.title}
        size="sm"
        aside={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setAdding('article')}>
              <PenLine aria-hidden /> {p.add.article}
            </Button>
            <Button size="sm" variant="ink" onClick={() => setAdding('file')}>
              <FilePlus2 aria-hidden /> {p.add.file}
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap gap-3">
        <Input className="max-w-64" placeholder={tb.filter} aria-label={tb.filter} value={text} onChange={(e) => (setText(e.target.value), setPage(1))} />
        <Select value={kind} onValueChange={(v) => (setKind(v as KnowledgeKind | typeof ALL), setPage(1))}>
          <SelectTrigger className="w-44" aria-label={tb.allKinds}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{tb.allKinds}</SelectItem>
            {KNOWLEDGE_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {p.kinds[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => (setStatus(v as KnowledgeStatus | typeof ALL), setPage(1))}>
          <SelectTrigger className="w-40" aria-label={tb.allStatuses}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{tb.allStatuses}</SelectItem>
            {KNOWLEDGE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {p.status[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {q.isPending ? (
        <LoadingBlock rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} compact />
      ) : q.data.items.length === 0 ? (
        <EmptyState title={tb.empty} body={tb.emptyBody} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tb.source}</TableHead>
                  <TableHead>{tb.who}</TableHead>
                  <TableHead>{tb.status}</TableHead>
                  <TableHead className="text-end">{tb.pieces}</TableHead>
                  <TableHead>{tb.indexed}</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.items.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="max-w-80">
                      <div className="truncate font-medium" title={s.title}>
                        {s.title}
                      </div>
                      <div className="text-[13px] text-muted-foreground">{p.kinds[s.kind]}</div>
                    </TableCell>
                    <TableCell className="text-sm">{p.visibility[s.visibility]}</TableCell>
                    <TableCell>
                      <span className="flex flex-col gap-1">
                        <Chip tone={STATUS_TONE[s.status]}>{p.status[s.status]}</Chip>
                        {s.error && (
                          <span className="max-w-64 truncate text-[12px] text-muted-foreground" title={s.error}>
                            {s.error}
                          </span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-end tabular-nums">{f.number(s.chunkCount)}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{s.indexedAt ? f.dateTime(s.indexedAt) : '—'}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={fill(tb.actions, { name: s.title })}>
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => reindex.mutate(s)}>{tb.reindex}</DropdownMenuItem>
                          {own(s) && <DropdownMenuItem onSelect={() => setEditing(s)}>{tb.edit}</DropdownMenuItem>}
                          {own(s) && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(s)}>
                              {tb.remove}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-between text-sm">
              <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
                {tb.prev}
              </Button>
              <span className="text-muted-foreground">{fill(tb.page, { page: f.number(page), pages: f.number(pages) })}</span>
              <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>
                {tb.next}
              </Button>
            </div>
          )}
        </>
      )}
      <AddDialog mode={adding} onClose={() => setAdding(null)} />
      <EditDialog source={editing} onClose={() => setEditing(null)} />
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{fill(tb.removeTitle, { name: removing?.title ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{tb.removeBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.common.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={(e) => (e.preventDefault(), removing && remove.mutate(removing))}>
              {tb.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}

/** "Who can see it" and, for one course, which course. */
function ScopeFields({ id, visibility, courseId, onVisibility, onCourse, invalidCourse }: { id: string; visibility: KnowledgeVisibility; courseId: string; onVisibility: (v: KnowledgeVisibility) => void; onCourse: (v: string) => void; invalidCourse: boolean }) {
  const { t } = useI18n();
  const p = t.admin.knowledgePage;
  const courses = useCourses();
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-vis`}>{p.add.visibility}</Label>
        <Select value={visibility} onValueChange={(v) => onVisibility(v as KnowledgeVisibility)}>
          <SelectTrigger id={`${id}-vis`} aria-describedby={`${id}-vis-hint`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KNOWLEDGE_VISIBILITIES.map((v) => (
              <SelectItem key={v} value={v}>
                {p.visibility[v]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span id={`${id}-vis-hint`} className="text-[13px] text-muted-foreground">
          {p.visibilityHint}
        </span>
      </div>
      {visibility === 'COURSE' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-course`}>{p.add.course}</Label>
          <Select value={courseId || undefined} onValueChange={onCourse}>
            <SelectTrigger id={`${id}-course`} aria-invalid={invalidCourse || undefined}>
              <SelectValue placeholder={p.add.pickCourse} />
            </SelectTrigger>
            <SelectContent>
              {(courses.data?.items ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.titleEn}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </>
  );
}

function AddDialog({ mode, onClose }: { mode: 'article' | 'file' | null; onClose: () => void }) {
  const { t } = useI18n();
  const p = t.admin.knowledgePage;
  const id = useId();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [visibility, setVisibility] = useState<KnowledgeVisibility>('PUBLIC');
  const [courseId, setCourseId] = useState('');
  const [tried, setTried] = useState(false);
  const reset = () => (setTitle(''), setBody(''), setFile(null), setVisibility('PUBLIC'), setCourseId(''), setTried(false));
  const close = () => (reset(), onClose());
  const save = useMutation({
    mutationFn: () =>
      mode === 'article'
        ? knowledgeAdminApi.addArticle({ title: title.trim(), body: body.trim(), visibility, courseId: visibility === 'COURSE' ? courseId : null })
        : knowledgeAdminApi.uploadFile(file!, { title: title.trim() || undefined, visibility, courseId: visibility === 'COURSE' ? courseId : null }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: KEY }), toast.success(p.add.added), close()),
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  const courseMissing = visibility === 'COURSE' && !courseId;
  const invalid = courseMissing || (mode === 'article' ? title.trim().length < 2 || !body.trim() : !file);
  return (
    <Dialog open={!!mode} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{mode === 'article' ? p.add.article : p.add.file}</DialogTitle>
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
          {mode === 'file' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-file`}>{p.add.fileLabel}</Label>
              <Input id={`${id}-file`} type="file" accept=".pdf,.docx,.pptx,.xlsx,.png,.jpg,.jpeg,.webp,.txt,.md,.html,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-invalid={(tried && !file) || undefined} aria-describedby={`${id}-file-hint`} />
              <span id={`${id}-file-hint`} className="text-[13px] text-muted-foreground">
                {p.add.fileHint}
              </span>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-title`}>{p.add.title}</Label>
            <Input id={`${id}-title`} value={title} maxLength={200} placeholder={mode === 'file' ? file?.name.replace(/\.[^.]+$/, '') : undefined} onChange={(e) => setTitle(e.target.value)} aria-invalid={(tried && mode === 'article' && title.trim().length < 2) || undefined} />
          </div>
          {mode === 'article' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-body`}>{p.add.body}</Label>
              <Textarea id={`${id}-body`} rows={10} value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={(tried && !body.trim()) || undefined} aria-describedby={`${id}-body-hint`} />
              <span id={`${id}-body-hint`} className="text-[13px] text-muted-foreground">
                {p.add.bodyHint}
              </span>
            </div>
          )}
          <ScopeFields id={id} visibility={visibility} courseId={courseId} onVisibility={setVisibility} onCourse={setCourseId} invalidCourse={tried && courseMissing} />
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form={id} variant="ink" disabled={save.isPending}>
            {save.isPending ? t.common.saving : p.add.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ source, onClose }: { source: KnowledgeSourceView | null; onClose: () => void }) {
  // Remount per source so the fields start from its values.
  return source ? <EditForm key={source.id} source={source} onClose={onClose} /> : null;
}

function EditForm({ source, onClose }: { source: KnowledgeSourceView; onClose: () => void }) {
  const { t } = useI18n();
  const p = t.admin.knowledgePage;
  const id = useId();
  const qc = useQueryClient();
  const [title, setTitle] = useState(source.title);
  const [visibility, setVisibility] = useState<KnowledgeVisibility>(source.visibility);
  const [courseId, setCourseId] = useState(source.courseId ?? '');
  const save = useMutation({
    mutationFn: () => knowledgeAdminApi.update(source.id, { title: title.trim(), visibility, courseId: visibility === 'COURSE' ? courseId : null }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: KEY }), toast.success(p.table.saved), onClose()),
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  const invalid = title.trim().length < 2 || (visibility === 'COURSE' && !courseId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{p.table.edit}</DialogTitle>
        </DialogHeader>
        <form id={id} className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), !invalid && save.mutate())}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-title`}>{p.add.title}</Label>
            <Input id={`${id}-title`} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <ScopeFields id={id} visibility={visibility} courseId={courseId} onVisibility={setVisibility} onCourse={setCourseId} invalidCourse={visibility === 'COURSE' && !courseId} />
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button type="submit" form={id} variant="ink" disabled={save.isPending || invalid}>
            {save.isPending ? t.common.saving : t.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Search tester ─────────────

function SearchCard() {
  const { t, fill } = useI18n();
  const p = t.admin.knowledgePage;
  const s = p.test;
  const id = useId();
  const [query, setQuery] = useState('');
  const [asUser, setAsUser] = useState('');
  const [answer, setAnswer] = useState(false);
  const run = useMutation({
    mutationFn: () => knowledgeAdminApi.search({ query: query.trim(), asUserEmail: asUser.trim() || undefined, answer }),
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });
  const r: KnowledgeSearchResult | undefined = run.data;
  return (
    <Panel>
      <SectionHeader title={s.title} size="sm" />
      <p className="text-sm text-muted-foreground">{s.intro}</p>
      <form className="grid gap-4 md:grid-cols-[2fr_1fr]" onSubmit={(e) => (e.preventDefault(), query.trim() && run.mutate())}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-q`}>{s.query}</Label>
          <Input id={`${id}-q`} value={query} maxLength={1000} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-as`}>{s.asUser}</Label>
          <Input id={`${id}-as`} type="email" dir="ltr" placeholder={s.asYou} value={asUser} onChange={(e) => setAsUser(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-4 md:col-span-2">
          <Button type="submit" variant="ink" disabled={run.isPending || !query.trim()}>
            {run.isPending ? s.running : s.run}
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={answer} onCheckedChange={(v) => setAnswer(v === true)} />
            {s.answer}
          </label>
        </div>
      </form>
      {r && (
        <div className="flex flex-col gap-4 border-t border-border pt-4" aria-live="polite">
          <p className="text-[13px] text-muted-foreground">
            {fill(s.as, { who: r.as.email ?? s.public })} · {r.usedVectors ? p.stats.hybrid : p.stats.keywordOnly}
          </p>
          {r.answer && (
            <div className="rounded-lg border border-border bg-background p-4">
              <h3 className="mb-2 text-sm font-semibold">{s.answerTitle}</h3>
              <p className="whitespace-pre-wrap text-sm">{r.answer.text}</p>
            </div>
          )}
          {r.hits.length === 0 ? (
            <p className="text-sm text-muted-foreground">{s.none}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {r.hits.map((h, i) => (
                <li key={h.chunkId} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      [{i + 1}] {h.title}
                      {h.heading && <span className="text-muted-foreground"> · {h.heading}</span>}
                    </span>
                    <span className="flex gap-1.5">
                      <Chip>{p.kinds[h.kind]}</Chip>
                      <Chip>{p.visibility[h.visibility]}</Chip>
                      {h.matchedBy.map((m) => (
                        <Chip key={m} tone="sky">
                          {m === 'vector' ? s.meaning : s.keywords}
                        </Chip>
                      ))}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-muted-foreground">{h.text}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Panel>
  );
}
