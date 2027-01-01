import { BarChart3, Building2, Check, CircleAlert, CircleCheck, CircleHelp, CircleX, FlaskConical, Gauge, History, ListChecks, Settings2, Signature } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TimeAgo } from '@/components/condition-ui';
import { TimelineItem } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { Classification, DATA_WORDS, KIND_WORDS, PILOT_STATUS, PilotStatus, type PilotRow } from '@/components/pilot-ui';
import { ApiError, Card, Empty, Field, fmtDate, ghostButtonCls, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow, Facility } from '@/lib/types';
import { activatePilot, decideReview, prepareReview, setPilotStatus, snapshotKpis } from '../actions';

interface ChecklistItem { key: string; scope: 'TENANT' | 'ASSET'; assetId: string | null; label: string; status: 'PASS' | 'WARNING' | 'GAP' | 'UNAVAILABLE'; blocking: boolean; detail: string; gaps?: string[] }
interface Checklist { status: string; at: string; items: ChecklistItem[]; blockingGaps: number; warnings: number; sha256: string }
interface Kpi { key: string; group: string; label: string; status: 'MEASURED' | 'NOT_MEASURED'; value: number | null; unit: string; numerator: number | null; denominator: number | null; reason?: string; classification: string; target: { target: number; comparator: string; met: boolean | null } | null }
interface KpiView { window: { from: string; to: string }; dataClassification: string; kpis: Kpi[]; sources: Record<string, boolean> }
interface PilotDetail extends PilotRow {
  events: { id: string; kind: string; fromStatus: string | null; toStatus: string | null; actorId: string; reason: string | null; occurredAt: string }[];
  kpiSnapshots: { id: string; windowFrom: string; windowTo: string; dataClassification: string; computedAt: string; sha256: string }[];
}
interface RunRow { id: string; scenarioKey: string; title: string; status: string; passed: number; failed: number; dataClassification: string; finishedAt: string }

const GROUPS: Record<string, string> = { IOT_DATA: 'Sensor Data', CONDITION_MONITORING: 'Condition Monitoring', MAINTENANCE_WORKFLOW: 'Maintenance Work', MAINTENANCE_ASSURANCE: 'Maintenance Assurance' };
const SOURCES: Record<string, string> = { telemetry: 'sensor data', monitoring: 'condition monitoring', assurance: 'assurance records', asset: 'equipment register' };

const fmtKpi = (k: Kpi) => (k.value === null ? '—' : k.unit === 'ratio' ? `${+(k.value * 100).toFixed(1)}%` : `${+k.value.toFixed(2)} ${k.unit}`);
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const sentence = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const scenarioName = (title: string) => sentence(title.replace(/^Scenario \d+( \(Phase \d+\))?:\s*/, ''));

function ItemIcon({ i }: { i: ChecklistItem }) {
  if (i.status === 'PASS') return <CircleCheck aria-label="done" className="h-5 w-5 shrink-0 text-ok" />;
  if (i.status === 'UNAVAILABLE') return <CircleHelp aria-label="could not be checked" className="h-5 w-5 shrink-0 text-subtle" />;
  if (i.blocking) return <CircleX aria-label="blocks the start" className="h-5 w-5 shrink-0 text-bad" />;
  return <CircleAlert aria-label="worth fixing" className="h-5 w-5 shrink-0 text-warn" />;
}

function ChecklistRow({ i }: { i: ChecklistItem }) {
  return (
    <li className="flex gap-3 py-2.5">
      <ItemIcon i={i} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {i.label}
          {i.status !== 'PASS' && (i.blocking ? <span className="rounded-full bg-bad/10 px-2 py-0.5 text-[11px] font-semibold text-bad">Must fix to start</span> : <span className="rounded-full bg-warn/10 px-2 py-0.5 text-[11px] font-semibold text-warn">Worth fixing</span>)}
        </p>
        <p className="text-xs text-muted">{sentence(i.detail)}</p>
        {i.gaps && i.gaps.length > 0 && i.status !== 'PASS' && (
          <ul className="mt-1 space-y-0.5 text-xs text-soft">
            {i.gaps.slice(0, 6).map((g) => <li key={g}>• {g}</li>)}
            {i.gaps.length > 6 && <li className="text-muted">and {i.gaps.length - 6} more</li>}
          </ul>
        )}
      </div>
    </li>
  );
}

/** The four stages of a deployment, with the current one highlighted. */
function Journey({ stage }: { stage: number }) {
  const steps = ['Set up', 'Check readiness', 'Sign off', 'Start'];
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm">
      {steps.map((s, k) => (
        <li key={s} className="flex items-center gap-2">
          <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${k < stage ? 'bg-ok text-on-brand' : k === stage ? 'bg-brand text-on-brand' : 'bg-inset text-muted'}`}>{k < stage ? <Check aria-hidden className="h-3.5 w-3.5" /> : k + 1}</span>
          <span className={k === stage ? 'font-medium' : k < stage ? 'text-soft' : 'text-muted'}>{s}</span>
          {k < steps.length - 1 && <span aria-hidden className={`h-px w-6 sm:w-10 ${k < stage ? 'bg-ok' : 'bg-line-strong'}`} />}
        </li>
      ))}
    </ol>
  );
}

function StatusChange({ pilotId, to, label, help, danger }: { pilotId: string; to: string; label: string; help: string; danger?: boolean }) {
  return (
    <ModalForm triggerLabel={label} plusIcon={false} triggerClassName={smallGhostCls} title={label} description={help} action={setPilotStatus.bind(null, pilotId)} submitLabel={label}>
      <input type="hidden" name="status" value={to} />
      <Field label="Why?" hint={danger ? 'This cannot be undone.' : 'Kept in the history'}><textarea name="reason" required minLength={10} rows={3} className={inputCls} /></Field>
    </ModalForm>
  );
}

export default async function PilotPage(props: PageProps<'/pilots/[id]'>) {
  const { id } = await props.params;
  const session = await requireSession();
  const p = encodeURIComponent(id);
  const [pilot, checklist, kpis, runs, assets, facilities] = await Promise.all([
    api<PilotDetail>(`/api/assurance/v1/pilots/${p}`),
    api<Checklist>(`/api/assurance/v1/pilots/${p}/checklist`),
    api<KpiView>(`/api/assurance/v1/pilots/${p}/kpis`),
    api<RunRow[]>(`/api/assurance/v1/validation-runs?pilotId=${p}`),
    api<AssetRow[]>('/api/asset/v1/assets'),
    api<Facility[]>('/api/asset/v1/facilities'),
  ]);
  if (!pilot.ok) return <ApiError result={pilot} what="pilot" />;
  const d = pilot.data;
  const engineer = hasRole(session, 'HVAC_ENGINEER');
  const canPrepare = hasRole(session, 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR');
  const canManage = hasRole(session, 'FACILITY_MANAGER', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const canSnapshot = hasRole(session, 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN');
  const latest = d.reviews[0];
  const now = new Date();
  const assetById = new Map((assets.ok ? assets.data : []).map((a) => [a.id, a]));
  const facility = facilities.ok ? facilities.data.find((f) => f.id === d.facilityId) : undefined;
  const who = (uid: string | null) => (!uid ? 'someone' : uid === session.userId ? 'you' : 'another person');

  // 0 set up, 1 readiness, 2 sign-off, 3 start; 4 when it has run.
  const stage = d.status === 'ACTIVE' || d.status === 'SUSPENDED' || d.status === 'CLOSED' ? 4 : latest?.decision === 'APPROVED' ? 3 : latest && !latest.decision ? 2 : d.status === 'COMMISSIONING' || latest ? 1 : 0;
  const open = d.status !== 'ACTIVE' && d.status !== 'SUSPENDED' && d.status !== 'CLOSED';
  const undecided = latest && !latest.decision ? latest : undefined;
  const iPrepared = undecided?.preparedBy === session.userId;

  // Checklist, grouped: what blocks the start first, then each piece of equipment, then organisation settings.
  const items = checklist.ok ? checklist.data.items : [];
  const done = items.filter((i) => i.status === 'PASS').length;
  const assetIds = [...new Set(items.filter((i) => i.scope === 'ASSET').map((i) => i.assetId ?? ''))];
  const tenantItems = items.filter((i) => i.scope === 'TENANT');

  // Next step, in words, with the actions that move it on.
  let next: { title: string; text: ReactNode; actions: ReactNode[] } = { title: 'Nothing to do', text: PILOT_STATUS[d.status]?.help ?? '', actions: [] };
  const prepare = canPrepare && open ? (
    <ModalForm key="prep" triggerLabel={latest ? 'Check again and ask for sign-off' : 'Check readiness and ask for sign-off'} plusIcon={false} triggerClassName={smallButtonCls} title="Ask for Sign-Off" description="This takes the checklist as it is right now and sends it to another HVAC engineer to sign off." action={prepareReview.bind(null, d.id)} submitLabel="Ask for sign-off">
      {checklist.ok && checklist.data.blockingGaps > 0 && <p className="rounded-lg bg-bad/5 p-3 text-sm text-bad">{checklist.data.blockingGaps} item(s) still block the start. It can be sent, but it cannot be approved until they are fixed.</p>}
      <Field label="Note for the engineer" hint="Optional"><textarea name="note" rows={3} className={inputCls} /></Field>
    </ModalForm>
  ) : null;
  if (open && !latest) next = { title: 'Check readiness', text: 'Work through the checklist below. When it is ready, ask another HVAC engineer to sign it off.', actions: [prepare] };
  else if (open && undecided) {
    const decide = (decision: 'APPROVED' | 'REJECTED', label: string, cls: string) => (
      <ModalForm key={decision} triggerLabel={label} plusIcon={false} triggerClassName={cls} title={decision === 'APPROVED' ? 'Sign Off This Pilot' : 'Turn Down the Sign-Off'} description={decision === 'APPROVED' ? 'You confirm the checklist below is complete and the pilot can start.' : 'Say what needs to change. They can ask again once it is fixed.'} action={decideReview.bind(null, d.id, undecided.id)} submitLabel={label}>
        <input type="hidden" name="decision" value={decision} />
        <Field label={decision === 'APPROVED' ? 'What you checked' : 'What needs to change'}><textarea name="comment" required minLength={10} rows={4} className={inputCls} /></Field>
      </ModalForm>
    );
    next = {
      title: 'Waiting for sign-off',
      text: iPrepared ? 'You asked for this sign-off, so a different HVAC engineer approves it.'
        : !engineer && !canPrepare ? 'An HVAC engineer will look at the checklist and sign it off.'
        : undecided.blockingGaps > 0 ? `${undecided.blockingGaps} item(s) still block the start, so it can only be turned down for now.`
        : 'Look through the checklist below, then sign it off or turn it down.',
      actions: iPrepared || !canPrepare ? [prepare] : [engineer && undecided.blockingGaps === 0 ? decide('APPROVED', 'Sign off', smallButtonCls) : null, decide('REJECTED', 'Turn down', smallGhostCls), prepare],
    };
  } else if (open && latest?.decision === 'REJECTED') next = { title: 'Sign-off turned down', text: <>Fix what was raised{latest.decisionComment ? <>: &ldquo;{latest.decisionComment}&rdquo;</> : ''}, then ask again.</>, actions: [prepare] };
  else if (open && latest?.decision === 'APPROVED') next = {
    title: 'Ready to start',
    text: d.status === 'COMMISSIONING' ? 'It has been signed off. Start it while the checklist is unchanged; if anything changes, it needs signing off again.' : 'It has been signed off.',
    actions: [
      canManage && d.status === 'COMMISSIONING' ? (
        <ModalForm key="go" triggerLabel="Start pilot" plusIcon={false} triggerClassName={smallButtonCls} title="Start the Pilot" description="The checklist is compared with the signed-off one. If anything changed since, it will not start." action={activatePilot.bind(null, d.id)} submitLabel="Start pilot">
          <Field label="Why now?" hint="Kept in the history"><textarea name="reason" required minLength={10} rows={3} className={inputCls} /></Field>
        </ModalForm>
      ) : null,
      prepare,
    ],
  };
  else if (d.status === 'ACTIVE') next = { title: 'Running', text: `Started ${d.startsOn ? fmtDate(d.startsOn) : ''}. Watch its results below.`, actions: [] };

  const moves: ReactNode[] = !canManage ? [] : (
    d.status === 'PLANNING' ? [<StatusChange key="c" pilotId={d.id} to="COMMISSIONING" label="Start getting ready" help="Move it on to working through the readiness checklist." />]
    : d.status === 'COMMISSIONING' ? [<StatusChange key="p" pilotId={d.id} to="PLANNING" label="Back to planning" help="Go back to setting it up." />]
    : d.status === 'ACTIVE' ? [<StatusChange key="s" pilotId={d.id} to="SUSPENDED" label="Pause" help="Stop the pilot for now. A paused pilot can only be closed afterwards." />]
    : []
  ).concat(d.status !== 'CLOSED' ? [<StatusChange key="x" pilotId={d.id} to="CLOSED" label="Close" help="Finish this deployment for good. Its history is kept." danger />] : []);

  const kpiGroups = kpis.ok ? [...new Set(kpis.data.kpis.map((k) => k.group))] : [];

  return (
    <>
      <PageHeader
        title={d.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PilotStatus status={d.status} />
            <span className="font-mono text-xs text-subtle">{d.code}</span>
            <span>{KIND_WORDS[d.kind]?.label ?? d.kind}</span>
            <Classification value={d.dataClassification} />
            {facility && <Link href={`/facilities/${facility.id}`} className="inline-flex items-center gap-1 hover:text-brand"><Building2 aria-hidden className="h-3.5 w-3.5" />{facility.name}</Link>}
            <span className="inline-flex items-center gap-1"><Gauge aria-hidden className="h-3.5 w-3.5" />{d.assetIds.length} equipment</span>
          </span>
        }
        action={<Link href="/pilots" className={ghostButtonCls}>All Pilots</Link>}
      />
      {d.dataClassification !== 'ACTUAL' && <p className="mb-4 rounded-xl border border-info/30 bg-info/5 p-3 text-sm text-soft">This deployment uses <b>{DATA_WORDS[d.dataClassification]?.label.toLowerCase()}</b>. Its results show how the software behaves, not how the site performs, and are never reported as pilot performance.</p>}

      <div className="space-y-6">
        <Card>
          <Journey stage={stage} />
          <div className="mt-4 flex flex-wrap items-start justify-between gap-4 border-t border-line pt-4">
            <div className="min-w-0 max-w-2xl">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Next step</p>
              <p className="mt-0.5 text-lg font-semibold">{next.title}</p>
              <p className="mt-1 text-sm text-soft">{next.text}</p>
              {d.objectives && <p className="mt-3 text-sm"><span className="text-muted">What we want to learn: </span>{d.objectives}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">{next.actions}{moves}</div>
          </div>
        </Card>

        <Card
          title="Readiness Checklist"
          icon={ListChecks}
          action={checklist.ok ? <span className="text-xs text-muted">checked <TimeAgo at={checklist.data.at} /></span> : undefined}
        >
          {!checklist.ok ? <ApiError result={checklist} what="checklist" /> : (
            <>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span><b>{done}</b> of {items.length} done</span>
                  <span className="flex gap-3 text-xs">
                    {checklist.data.blockingGaps > 0 ? <span className="font-medium text-bad">{checklist.data.blockingGaps} must be fixed to start</span> : <span className="font-medium text-ok">Nothing blocks the start</span>}
                    {checklist.data.warnings > 0 && <span className="text-warn">{checklist.data.warnings} worth fixing</span>}
                  </span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-inset"><div className={`h-full rounded-full ${checklist.data.blockingGaps ? 'bg-warn' : 'bg-ok'}`} style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div>
              </div>

              <div className="mt-5 grid gap-4 lg:grid-cols-2">
                {assetIds.map((aid) => {
                  const a = assetById.get(aid);
                  const mine = items.filter((i) => i.scope === 'ASSET' && (i.assetId ?? '') === aid);
                  const ok = mine.every((i) => i.status === 'PASS');
                  return (
                    <section key={aid} className="rounded-xl border border-line p-4">
                      <header className="flex items-center justify-between gap-2">
                        {a ? <Link href={`/assets/${a.id}`} className="flex min-w-0 items-center gap-2 font-medium hover:text-brand"><Gauge aria-hidden className="h-4 w-4 shrink-0 text-muted" /><span className="truncate">{a.name}</span><span className="text-xs font-normal text-muted">{a.assetTag}</span></Link> : <span className="font-medium">Equipment</span>}
                        <span className={`text-xs ${ok ? 'text-ok' : 'text-muted'}`}>{mine.filter((i) => i.status === 'PASS').length}/{mine.length}</span>
                      </header>
                      <ul className="mt-1 divide-y divide-line">{mine.map((i) => <ChecklistRow key={i.key} i={i} />)}</ul>
                    </section>
                  );
                })}
                {tenantItems.length > 0 && (
                  <section className="rounded-xl border border-line p-4">
                    <header className="flex items-center gap-2 font-medium"><Settings2 aria-hidden className="h-4 w-4 text-muted" />Organisation Settings</header>
                    <ul className="mt-1 divide-y divide-line">{tenantItems.map((i) => <ChecklistRow key={i.key} i={i} />)}</ul>
                  </section>
                )}
              </div>
            </>
          )}
        </Card>

        <Card
          title="Results"
          icon={BarChart3}
          action={kpis.ok ? (
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {fmtDate(kpis.data.window.from)} to {fmtDate(kpis.data.window.to)}
              {canSnapshot && (
                <ModalForm triggerLabel="Save a Snapshot" plusIcon={false} triggerClassName={smallGhostCls} title="Save a Snapshot" description="Freeze the results for a period so they can be quoted later without changing." action={snapshotKpis.bind(null, d.id)} submitLabel="Save snapshot">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="From"><input name="from" type="datetime-local" required defaultValue={toLocalInput(new Date(now.getTime() - 7 * 86_400_000))} className={inputCls} /></Field>
                    <Field label="To"><input name="to" type="datetime-local" required defaultValue={toLocalInput(now)} className={inputCls} /></Field>
                  </div>
                </ModalForm>
              )}
            </span>
          ) : undefined}
        >
          {!kpis.ok ? <ApiError result={kpis} what="results" /> : (
            <div className="space-y-5">
              {Object.entries(kpis.data.sources).some(([, v]) => !v) && <p className="rounded-lg bg-warn/5 p-3 text-sm text-warn">Some results could not be worked out because {Object.entries(kpis.data.sources).filter(([, v]) => !v).map(([k]) => SOURCES[k] ?? k).join(' and ')} did not answer.</p>}
              {kpiGroups.map((g) => (
                <section key={g}>
                  <h3 className="mb-2 text-sm font-medium text-soft">{GROUPS[g] ?? sentence(g.replaceAll('_', ' ').toLowerCase())}</h3>
                  <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {kpis.data.kpis.filter((k) => k.group === g).map((k) => (
                      <li key={k.key} className="rounded-xl border border-line p-3">
                        <p className="text-xs text-muted">{k.label}</p>
                        {k.status === 'MEASURED' ? (
                          <>
                            <p className="mt-1 text-2xl font-semibold tabular-nums">{fmtKpi(k)}</p>
                            <p className="text-xs text-muted">{k.numerator !== null ? `${k.numerator} of ${k.denominator}` : `from ${k.denominator ?? 0} record(s)`}</p>
                          </>
                        ) : (
                          <>
                            <p className="mt-1 text-sm font-medium text-subtle">Not measured yet</p>
                            {k.reason && <p className="text-xs text-muted">{sentence(k.reason)}</p>}
                          </>
                        )}
                        <p className="mt-2 text-xs">{k.target ? <span className={k.target.met === null ? 'text-muted' : k.target.met ? 'text-ok' : 'text-bad'}>Target {k.target.comparator === 'GTE' ? 'at least' : 'at most'} {k.target.target}{k.target.met === null ? '' : k.target.met ? ': met' : ': not met'}</span> : <span className="text-subtle">No target agreed</span>}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {d.kpiSnapshots.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-sm text-brand">Saved snapshots ({d.kpiSnapshots.length})</summary>
                  <ul className="mt-2 space-y-1 text-sm text-soft">{d.kpiSnapshots.map((s) => <li key={s.id}>{fmtDate(s.windowFrom)} to {fmtDate(s.windowTo)} <span className="text-xs text-muted">· saved <TimeAgo at={s.computedAt} /> · {DATA_WORDS[s.dataClassification]?.label.toLowerCase()} · fingerprint <span className="font-mono">{s.sha256.slice(0, 12)}</span></span></li>)}</ul>
                </details>
              )}
            </div>
          )}
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Sign-Offs" icon={Signature}>
            {d.reviews.length === 0 ? <Empty>No sign-off asked for yet.</Empty> : (
              <ol className="ml-1 border-l border-line">
                {d.reviews.map((r) => (
                  <TimelineItem key={r.id} tone={r.decision === 'APPROVED' ? 'ok' : r.decision === 'REJECTED' ? 'bad' : 'warn'}>
                    <p className="text-sm font-medium">{r.decision === 'APPROVED' ? 'Signed off' : r.decision === 'REJECTED' ? 'Turned down' : 'Waiting for sign-off'}</p>
                    <p className="text-xs text-muted">Asked by {who(r.preparedBy)} · <TimeAgo at={r.preparedAt} /> · {r.blockingGaps === 0 ? 'nothing blocking' : `${r.blockingGaps} blocking`}{r.warnings ? `, ${r.warnings} worth fixing` : ''}</p>
                    {r.note && <p className="mt-1 text-sm text-soft">&ldquo;{r.note}&rdquo;</p>}
                    {r.decision && <p className="mt-1 text-sm text-soft">{r.decision === 'APPROVED' ? 'Approved' : 'Turned down'} by {who(r.decidedBy)} · <TimeAgo at={r.decidedAt} />{r.decisionComment && <>: &ldquo;{r.decisionComment}&rdquo;</>}</p>}
                  </TimelineItem>
                ))}
              </ol>
            )}
          </Card>

          <Card title="History" icon={History}>
            {d.events.length === 0 ? <Empty>Nothing yet.</Empty> : (
              <ol className="ml-1 border-l border-line">
                {d.events.map((e) => (
                  <TimelineItem key={e.id} tone={e.toStatus === 'ACTIVE' ? 'ok' : e.toStatus === 'CLOSED' || e.toStatus === 'SUSPENDED' ? 'warn' : 'muted'}>
                    <p className="text-sm">{sentence(e.kind.replaceAll('_', ' ').toLowerCase())}{e.toStatus && e.fromStatus !== e.toStatus ? <span className="text-muted">: now {(PILOT_STATUS[e.toStatus]?.label ?? e.toStatus).toLowerCase()}</span> : ''}</p>
                    <p className="text-xs text-muted">{who(e.actorId)} · <TimeAgo at={e.occurredAt} /></p>
                    {e.reason && <p className="mt-0.5 text-sm text-soft">{e.reason}</p>}
                  </TimelineItem>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <Card title="Software Checks on This Deployment" icon={FlaskConical} action={<Link href="/validation" className="text-xs text-brand hover:underline">All checks</Link>}>
          {!runs.ok ? <ApiError result={runs} what="validation runs" /> : runs.data.length === 0 ? <Empty>No software check has been run against this deployment.</Empty> : (
            <ul className="divide-y divide-line">
              {runs.data.slice(0, 20).map((r) => {
                const total = r.passed + r.failed;
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    {r.status === 'PASSED' ? <CircleCheck aria-label="passed" className="h-5 w-5 text-ok" /> : <CircleX aria-label="did not pass" className="h-5 w-5 text-bad" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{scenarioName(r.title)}</p>
                      <p className="text-xs text-muted">{r.passed} of {total} checks passed · <TimeAgo at={r.finishedAt} /></p>
                    </div>
                    <Classification value={r.dataClassification} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

      </div>
    </>
  );
}
