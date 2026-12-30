import { BookOpenCheck, Check, CircleAlert, ClipboardList, FilePlus2, ListChecks, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { Guarantees, Step, TechnicalDetails, TimelineItem } from '@/components/explainer';
import { ApiError, Badge, buttonCls, Card, Chip, dangerButtonCls, Empty, fmtDate, inputCls, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { type CriteriaSetDoc, describeCriterion, KIND_HELP, KIND_LABEL, procedureWords } from '@/lib/criteria-words';
import { hasRole, requireSession } from '@/lib/session';
import { copyCriteriaSet, createCriteriaSet, criteriaAction } from '@/app/(app)/(assurance)/assurance/actions';

export const metadata = { title: 'Acceptance Criteria' };

interface SetRow { id: string; setKey: string; title: string }
interface Version {
  id: string; version: number; status: string; document: CriteriaSetDoc; problems?: string[];
  pinnedOn?: { id: string; recordNumber: string }[];
  effectiveFrom: string | null; effectiveTo: string | null; createdBy: string; approvedBy: string | null; approvedAt: string | null; changeNote: string; createdAt: string;
}
interface SetDetail extends SetRow { versions: Version[] }

/** A skeleton for writing a set by hand: every criterion refers to an approved limit or setting of the asset; no value is written here. */
const TEMPLATE = {
  schema: 'hvactor.assurance.acceptance-criteria/v1',
  setKey: 'TENANT_AHU_FILTER_OUTCOME',
  title: 'AHU filter replacement: what counts as successful',
  applicability: { equipmentTypes: ['AHU'] },
  criteria: [],
  sourceReferenceKeys: [],
};

const STATUS_WORD: Record<string, string> = { DRAFT: 'Draft', IN_REVIEW: 'In review', APPROVED: 'In use', SUPERSEDED: 'Replaced', REJECTED: 'Rejected', RETIRED: 'Retired' };
const JOURNEY = ['DRAFT', 'IN_REVIEW', 'APPROVED'] as const;

/** Draft → In review → In use, with the step the version has reached. */
function Journey({ status }: { status: string }) {
  const at = JOURNEY.indexOf(status as (typeof JOURNEY)[number]);
  const stopped = at < 0;
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs">
      {JOURNEY.map((s, i) => {
        const done = !stopped && i < at, now = !stopped && i === at;
        return (
          <li key={s} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden className={`h-px w-5 ${done || now ? 'bg-brand' : 'bg-line-strong'}`} />}
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${now ? 'bg-brand text-on-brand' : done ? 'bg-brand/10 text-brand' : 'bg-raised text-muted'}`}>
              {done && <Check aria-hidden className="h-3 w-3" />}{STATUS_WORD[s]}
            </span>
          </li>
        );
      })}
      {stopped && <li className="ml-1"><Badge status={status} label={STATUS_WORD[status]?.toLowerCase()} /></li>}
    </ol>
  );
}

function CriteriaList({ doc }: { doc: CriteriaSetDoc }) {
  const all = doc.criteria ?? [];
  const groups: [string, string, typeof all][] = [
    ['Must pass', 'These decide whether the work was successful.', all.filter((c) => c.mandatory)],
    ['Also checked', 'These support the result but do not decide it on their own.', all.filter((c) => !c.mandatory)],
  ];
  if (!all.length) return <p className="text-sm text-muted">No criteria in this version.</p>;
  return (
    <div className="space-y-4">
      {groups.filter(([, , list]) => list.length).map(([title, hint, list]) => (
        <section key={title}>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title} · {list.length}<span className="ml-2 font-normal normal-case tracking-normal text-subtle">{hint}</span></p>
          <ul className="mt-2 space-y-2">
            {list.map((c) => (
              <li key={c.criterionKey} className="flex gap-3 rounded-xl border border-line p-3">
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${c.mandatory ? 'bg-brand/10 text-brand' : 'bg-raised text-muted'}`}><ListChecks aria-hidden className="h-3.5 w-3.5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{c.label}</span>
                    <Chip tone={c.mandatory ? 'brand' : 'neutral'}>{KIND_LABEL[c.kind] ?? c.kind}</Chip>
                  </div>
                  <p className="mt-0.5 text-sm text-soft">{describeCriterion(c)}</p>
                  {c.explanation && <p className="mt-0.5 text-xs text-muted">{c.explanation}</p>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Panel({ tone, children }: { tone: 'brand' | 'warn' | 'muted'; children: ReactNode }) {
  const cls = { brand: 'border-brand/30 bg-brand/5', warn: 'border-warn/40 bg-warn/5', muted: 'border-line bg-raised/40' }[tone];
  return <div className={`rounded-xl border p-4 text-sm ${cls}`}>{children}</div>;
}

export default async function AcceptanceCriteriaPage() {
  const session = await requireSession();
  const r = await api<SetRow[]>('/api/assurance/v1/acceptance-criteria-sets');
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const who = (id: string | null) => (!id ? 'someone' : id === session.userId ? 'you' : `user ${id.slice(0, 8)}`);
  const details = r.ok ? await Promise.all(r.data.map((s) => api<SetDetail>(`/api/assurance/v1/acceptance-criteria-sets/${encodeURIComponent(s.id)}`))) : [];
  const sets = details.flatMap((d) => (d.ok ? [d.data] : []));

  return (
    <>
      <PageHeader
        hideTitle
        title="Acceptance Criteria"
        subtitle="What has to be true after maintenance for the work to count as successful. Your HVAC engineers write the checks; the system applies them to every assurance record."
      />
      {!r.ok ? <ApiError result={r} what="acceptance criteria" /> : (
        <div className="space-y-6">
          <Card title="How It Works" icon={Target}>
            <ol className="grid gap-5 lg:grid-cols-3">
              <Step n={1} title="An engineer writes a draft">
                A set lists the checks for a kind of equipment, for example &ldquo;filter pressure drop is below its warning limit after the work&rdquo;.
              </Step>
              <Step n={2} title="A second engineer reviews it">
                The author sends it for review. Another HVAC engineer approves it or sends it back with a reason.
              </Step>
              <Step n={3} title="It is used on new records">
                The approved version applies to records issued from then on. Each record remembers the exact version it was judged by.
              </Step>
            </ol>
            <Guarantees items={[
              'No numbers are stored here: checks point at each asset\'s own approved limits and settings.',
              'An approved version never changes; a change means a new version.',
              'Nobody approves their own draft.',
              'A check that cannot be worked out for an asset is reported, never guessed.',
            ]} />
          </Card>

          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              {details.some((d) => !d.ok) && <Panel tone="warn">Some sets could not be loaded. Refresh to try again.</Panel>}
              {sets.length === 0 ? <Card><Empty>No acceptance criteria sets yet. Records are judged by their procedure&apos;s own checks alone.</Empty></Card> : sets.map((s) => {
                const latest = s.versions[0]!;
                const inUse = s.versions.find((v) => v.status === 'APPROVED') ?? null;
                const open = s.versions.find((v) => v.status === 'DRAFT' || v.status === 'IN_REVIEW') ?? null;
                const shown = open ?? inUse ?? latest;
                const app = shown.document.applicability;
                return (
                  <Card key={s.id} title={s.title} icon={ClipboardList} action={inUse ? <Badge status="APPROVED" label={`version ${inUse.version} in use`} /> : <Badge status="DRAFT" label="not in use yet" />}>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-soft">
                      <span>For <b className="text-ink">{app?.equipmentTypes?.join(', ') || 'any equipment'}</b></span>
                      {!!app?.procedureKeys?.length && <span>with {app.procedureKeys.map(procedureWords).join(', ')} work</span>}
                      {!!inUse?.pinnedOn?.length && <span>used on {inUse.pinnedOn.length}{inUse.pinnedOn.length >= 100 ? '+' : ''} record{inUse.pinnedOn.length === 1 ? '' : 's'}</span>}
                    </div>
                    {shown.document.description && <p className="mt-2 text-sm text-muted">{shown.document.description}</p>}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm font-medium">Version {shown.version}{shown !== inUse && inUse ? <span className="font-normal text-muted"> (replaces version {inUse.version} when approved)</span> : null}</p>
                      <Journey status={shown.status} />
                    </div>

                    {open && (
                      <div className="mt-3">
                        {!!open.problems?.length && (
                          <Panel tone="warn">
                            <p className="flex items-center gap-2 font-medium text-warn"><CircleAlert aria-hidden className="h-4 w-4" />Needs fixing before it can be approved</p>
                            <ul className="mt-1 list-inside list-disc text-soft">{open.problems.map((p) => <li key={p}>{p}</li>)}</ul>
                          </Panel>
                        )}
                        {open.status === 'DRAFT' && (
                          <Panel tone="muted">
                            {open.createdBy === session.userId && engineer ? (
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <span>This is your draft. When it is ready, send it to another HVAC engineer to review.</span>
                                <ActionForm action={criteriaAction.bind(null, open.id, 'submit')} submitLabel="Send for review" submitClassName={buttonCls} />
                              </div>
                            ) : <span>Draft by {who(open.createdBy)}. They send it for review when it is ready.</span>}
                          </Panel>
                        )}
                        {open.status === 'IN_REVIEW' && (engineer && open.createdBy !== session.userId ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <ActionForm action={criteriaAction.bind(null, open.id, 'APPROVED')} submitLabel="Approve and put in use" submitClassName={buttonCls} className="flex flex-col gap-2 rounded-xl border border-ok/30 bg-ok/5 p-3">
                              <span className="text-sm text-soft">You have checked every criterion below against its references.</span>
                            </ActionForm>
                            <ActionForm action={criteriaAction.bind(null, open.id, 'REJECTED')} submitLabel="Send back" submitClassName={dangerButtonCls} className="flex flex-col gap-2 rounded-xl border border-bad/30 bg-bad/5 p-3">
                              <input name="comment" required minLength={10} placeholder="What needs to change (10+ characters)" className={inputCls} />
                            </ActionForm>
                          </div>
                        ) : (
                          <Panel tone="brand">Waiting for {open.createdBy === session.userId ? 'another' : 'an'} HVAC engineer to review. Sent by {who(open.createdBy)}.</Panel>
                        ))}
                        <p className="mt-2 text-sm text-soft"><span className="text-muted">What changes:</span> {open.changeNote}</p>
                      </div>
                    )}

                    <div className="mt-4"><CriteriaList doc={shown.document} /></div>

                    <details className="mt-4 rounded-xl border border-line p-3">
                      <summary className="cursor-pointer text-sm font-medium">All versions ({s.versions.length})</summary>
                      <ol className="relative ml-2 mt-3 border-l border-line">
                        {s.versions.map((v) => (
                          <TimelineItem key={v.id} tone={v.status === 'APPROVED' ? 'ok' : v.status === 'IN_REVIEW' || v.status === 'DRAFT' ? 'warn' : v.status === 'REJECTED' ? 'bad' : 'muted'}>
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <span className="font-medium">Version {v.version}</span>
                              <Badge status={v.status} label={STATUS_WORD[v.status]?.toLowerCase()} />
                              <span className="text-xs text-muted">{v.document.criteria?.length ?? 0} checks</span>
                            </div>
                            <p className="mt-0.5 text-sm text-soft">{v.changeNote}</p>
                            <p className="mt-0.5 text-xs text-muted">
                              Written {fmtDate(v.createdAt)} by {who(v.createdBy)}
                              {v.approvedAt && <> · approved {fmtDate(v.approvedAt)} by {who(v.approvedBy)}</>}
                              {(v.effectiveFrom || v.effectiveTo) && <> · valid {v.effectiveFrom ? `from ${fmtDate(v.effectiveFrom)}` : ''}{v.effectiveTo ? ` until ${fmtDate(v.effectiveTo)}` : ''}</>}
                              {!!v.pinnedOn?.length && <> · used on {v.pinnedOn.length} record{v.pinnedOn.length === 1 ? '' : 's'}</>}
                            </p>
                            {engineer && v.status === 'APPROVED' && (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-xs text-bad">Stop using this version</summary>
                                <ActionForm action={criteriaAction.bind(null, v.id, 'retire')} submitLabel="Retire" submitClassName={dangerButtonCls} className="mt-2 flex flex-wrap items-center gap-2">
                                  <input name="reason" required minLength={10} placeholder="Why (10+ characters)" className={inputCls} />
                                </ActionForm>
                                <p className="mt-1 text-xs text-muted">New records will then use only their procedure&apos;s checks for this equipment. Existing records keep this version.</p>
                              </details>
                            )}
                            <TechnicalDetails value={v.document} />
                          </TimelineItem>
                        ))}
                      </ol>
                    </details>

                    {engineer && !open && (
                      <details className="mt-3">
                        <summary className="cursor-pointer text-sm text-brand">Change these criteria</summary>
                        <ActionForm action={createCriteriaSet.bind(null, s.id)} submitLabel="Save as draft" submitClassName={smallGhostCls} className="mt-2 space-y-3">
                          <label className="block text-sm">
                            <span className="font-medium">What changes and why?</span>
                            <input name="changeNote" required minLength={10} placeholder="For example: add a vibration check after bearing work" className={`${inputCls} mt-1.5`} />
                          </label>
                          <details>
                            <summary className="cursor-pointer text-xs text-brand">Edit the criteria (technical)</summary>
                            <p className="mt-1 text-xs text-muted">The draft starts as a copy of version {latest.version}. Edit here, or save the copy and edit it later.</p>
                            <textarea name="document" rows={14} className={`${inputCls} mt-1 w-full font-mono text-xs`} defaultValue={JSON.stringify(latest.document, null, 2)} />
                          </details>
                        </ActionForm>
                      </details>
                    )}
                  </Card>
                );
              })}
            </div>

            <div className="space-y-6">
              {engineer ? (
                <Card title="New Set" icon={FilePlus2}>
                  {sets.length > 0 ? (
                    <ActionForm action={copyCriteriaSet} submitLabel="Save as draft" className="space-y-3">
                      <p className="text-sm text-soft">Start from an existing set, then adjust it. The new set is a draft until another engineer approves it.</p>
                      <label className="block text-sm"><span className="font-medium">Name</span>
                        <input name="title" required minLength={3} placeholder="For example: FCU filter work outcome" className={`${inputCls} mt-1.5`} />
                      </label>
                      <label className="block text-sm"><span className="font-medium">Start from</span>
                        <select name="from" required className={`${inputCls} mt-1.5`}>{sets.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
                      </label>
                      <label className="block text-sm"><span className="font-medium">Equipment types</span>
                        <input name="equipmentTypes" placeholder="Same as the original (e.g. AHU, FCU)" className={`${inputCls} mt-1.5`} />
                      </label>
                      <label className="block text-sm"><span className="font-medium">Why this set?</span>
                        <input name="changeNote" required minLength={10} placeholder="At least 10 characters" className={`${inputCls} mt-1.5`} />
                      </label>
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <label className="block"><span className="text-xs text-muted">Valid from (optional)</span><input type="date" name="effectiveFrom" className={`${inputCls} mt-1`} /></label>
                        <label className="block"><span className="text-xs text-muted">Valid until (optional)</span><input type="date" name="effectiveTo" className={`${inputCls} mt-1`} /></label>
                      </div>
                    </ActionForm>
                  ) : <p className="text-sm text-soft">No set to start from yet: write the first one by hand below.</p>}
                  <details className="mt-4 border-t border-line pt-3" open={sets.length === 0}>
                    <summary className="cursor-pointer text-xs text-brand">Write a set by hand (technical)</summary>
                    <p className="mt-2 text-xs text-muted">Each check names its kind and points at an approved limit level or setting key, never a number. It also needs at least one engineering reference. See docs/maintenance-assurance for the format.</p>
                    <ActionForm action={createCriteriaSet.bind(null, null)} submitLabel="Save as draft" submitClassName={smallGhostCls} className="mt-2 space-y-2">
                      <textarea name="document" rows={14} className={`${inputCls} w-full font-mono text-xs`} defaultValue={JSON.stringify(TEMPLATE, null, 2)} />
                      <input name="changeNote" required minLength={10} placeholder="Why this set (10 characters or more)" className={inputCls} />
                    </ActionForm>
                  </details>
                </Card>
              ) : <Card title="Writing Criteria" icon={FilePlus2}><Empty>HVAC engineers write and approve acceptance criteria.</Empty></Card>}

              <Card title="What a Check Can Look At" icon={BookOpenCheck}>
                <ul className="space-y-2.5">
                  {KIND_HELP.map(([k, help]) => (
                    <li key={k} className="flex items-start gap-2 text-sm">
                      <span className="w-24 shrink-0"><Chip>{KIND_LABEL[k]}</Chip></span>
                      <span className="text-soft">{help}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
