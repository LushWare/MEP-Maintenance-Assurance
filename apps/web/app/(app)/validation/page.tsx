import { Bug, CircleCheck, CircleX, FlaskConical, MapPin, Target } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { TimeAgo } from '@/components/condition-ui';
import { Guarantees, Step } from '@/components/explainer';
import { ModalForm } from '@/components/modal';
import { Classification } from '@/components/pilot-ui';
import { ApiError, Badge, Card, Empty, Field, fmtDate, inputCls, PageHeader, smallButtonCls, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import { moveDefect, reportDefect } from './actions';

export const metadata = { title: 'Validation and Defects' };

interface Run { id: string; scenarioKey: string; title: string; status: string; passed: number; failed: number; dataClassification: string; createdAt: string }
interface Summary { scenarios: Run[]; passed: number; failed: number; checks: number }
interface Defect { id: string; number: number; title: string; description: string; severity: string; category: string; status: string; resolution: string | null; retestRunId: string | null; foundIn: string | null; affectedArea: string | null; createdAt: string; updatedAt: string }

const SEVERITY: Record<string, { label: string; help: string; badge: string; bar: string }> = {
  CRITICAL: { label: 'Critical', help: 'Wrong engineering results, lost data or a security problem', badge: 'CRITICAL', bar: 'bg-bad' },
  HIGH: { label: 'High', help: 'A main task cannot be done, with no workaround', badge: 'CRITICAL', bar: 'bg-bad' },
  MEDIUM: { label: 'Medium', help: 'Something works badly but there is a workaround', badge: 'WARNING', bar: 'bg-warn' },
  LOW: { label: 'Low', help: 'Cosmetic or minor', badge: 'UNKNOWN', bar: 'bg-line-strong' },
};
const CATEGORY: Record<string, string> = {
  ENGINEERING_CALCULATION: 'Engineering calculation', ANOMALY_DETECTION: 'Anomaly detection', RECOMMENDATION: 'Recommendations', EQUIPMENT_SENSOR_MAPPING: 'Equipment and sensor links',
  TELEMETRY_LOSS_OR_DUPLICATION: 'Sensor data lost or doubled', WORK_ORDER_SYNC: 'Work order sync', OUTCOME_CLASSIFICATION: 'Maintenance outcome', EVIDENCE: 'Evidence and photos',
  OFFLINE_SYNC: 'Offline use', SECURITY_TENANT_ISOLATION: 'Security and data separation', END_TO_END_WORKFLOW: 'End-to-end workflow', USABILITY: 'Ease of use',
  PERFORMANCE: 'Speed', DEPLOYMENT: 'Installation and setup', OTHER: 'Other',
};
const STATUS: Record<string, { label: string; badge: string }> = {
  OPEN: { label: 'Open', badge: 'OPEN' }, IN_PROGRESS: { label: 'Being fixed', badge: 'IN_PROGRESS' }, RESOLVED: { label: 'Fixed, needs retest', badge: 'PENDING' },
  VERIFIED: { label: 'Confirmed fixed', badge: 'VERIFIED' }, WONT_FIX: { label: "Won't fix", badge: 'WONT_FIX' }, DUPLICATE: { label: 'Duplicate', badge: 'DUPLICATE' },
};
const FILTERS = [
  { key: 'ACTIVE', label: 'Needs work', match: (s: string) => s === 'OPEN' || s === 'IN_PROGRESS' },
  { key: 'RETEST', label: 'Needs retest', match: (s: string) => s === 'RESOLVED' },
  { key: 'DONE', label: 'Closed', match: (s: string) => s === 'VERIFIED' || s === 'WONT_FIX' || s === 'DUPLICATE' },
  { key: 'ALL', label: 'All', match: () => true },
];
const SEV_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

const sentence = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const scenarioName = (title: string) => sentence(title.replace(/^Scenario \d+( \(Phase \d+\))?:\s*/, ''));
const scenarioNo = (key: string) => Number(/^s(\d+)/.exec(key)?.[1] ?? 999);

/** One step a defect can take next, as its own small popup. */
function Move({ defect, to, label, title, help, primary, children }: { defect: Defect; to: string; label: string; title: string; help: string; primary?: boolean; children?: ReactNode }) {
  return (
    <ModalForm triggerLabel={label} plusIcon={false} triggerClassName={primary ? smallButtonCls : smallGhostCls} title={title} description={<>#{defect.number} {defect.title}. {help}</>} action={moveDefect.bind(null, defect.id)} submitLabel={label}>
      <input type="hidden" name="status" value={to} />
      {children}
      <Field label="Comment" hint="Kept in the defect's history"><textarea name="comment" required minLength={3} rows={3} className={inputCls} /></Field>
    </ModalForm>
  );
}

export default async function ValidationPage({ searchParams }: PageProps<'/validation'>) {
  const sp = await searchParams;
  const session = await requireSession();
  const canMove = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'SYSTEM_ADMIN');
  const [summary, defects] = await Promise.all([
    api<Summary>('/api/assurance/v1/validation-runs/summary'),
    api<Defect[]>('/api/assurance/v1/defects'),
  ]);
  const scenarios = summary.ok ? [...summary.data.scenarios].sort((a, b) => scenarioNo(a.scenarioKey) - scenarioNo(b.scenarioKey) || a.scenarioKey.localeCompare(b.scenarioKey)) : [];
  const passedRuns = scenarios.filter((r) => r.status === 'PASSED');
  const passing = passedRuns.length;
  const all = defects.ok ? defects.data : [];
  const filter = FILTERS.find((f) => f.key === sp.show) ?? FILTERS[0]!;
  const list = all.filter((d) => filter.match(d.status)).sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || b.number - a.number);
  const needWork = all.filter((d) => FILTERS[0]!.match(d.status));
  const serious = needWork.filter((d) => d.severity === 'CRITICAL' || d.severity === 'HIGH').length;

  const report = (
    <ModalForm wide triggerLabel="Report a Defect" title="Report a Defect" description="Describe what went wrong so someone can find it and fix it." action={reportDefect} submitLabel="Report defect">
      <Field label="What went wrong?" hint="A short summary"><input name="title" required minLength={5} className={inputCls} placeholder="e.g. Filter alert raised twice for the same reading" /></Field>
      <Field label="Details" hint="What you expected, and what happened instead"><textarea name="description" required minLength={10} rows={4} className={inputCls} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="How serious is it?"><select name="severity" className={inputCls} defaultValue="MEDIUM">{SEV_ORDER.map((k) => <option key={k} value={k}>{SEVERITY[k]!.label}: {SEVERITY[k]!.help}</option>)}</select></Field>
        <Field label="Which part of the system?"><select name="category" className={inputCls} defaultValue="OTHER">{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Where exactly?" hint="Optional, e.g. the page or feature"><input name="affectedArea" className={inputCls} /></Field>
        <Field label="When did you notice it?" hint='Optional, e.g. "pilot week 3, AHU-02"'><input name="foundIn" className={inputCls} /></Field>
      </div>
      <Field label="How to make it happen again" hint="Optional, step by step"><textarea name="reproduction" rows={3} className={inputCls} /></Field>
    </ModalForm>
  );

  return (
    <>
      <PageHeader
        title="Validation and Defects"
        subtitle="Automated checks that run the software through real-life situations, and a list of problems found along the way."
        action={report}
      />
      <div className="space-y-6">
        <Card title="How It Works" icon={Target}>
          <ol className="grid gap-5 lg:grid-cols-3">
            <Step n={1} title="Situations are played through">Each scenario acts out a real situation, like a dirty filter or a lost sensor, on simulated data and checks the software does the right thing.</Step>
            <Step n={2} title="Problems are reported">Anything that goes wrong, in a scenario or in a pilot, is reported here as a defect and worked on.</Step>
            <Step n={3} title="A fix is proven by a retest">A defect counts as fixed only once a scenario passes again after the fix.</Step>
          </ol>
          <Guarantees items={[
            'Scenario results show the software behaves as intended, not how site equipment performs.',
            'A defect is confirmed fixed only by a passing run recorded after the fix.',
            'Every change to a defect needs a comment, and its history is kept.',
            'Scenario runs are always marked as simulated data.',
          ]} />
        </Card>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-line bg-surface p-3"><p className="text-xs text-muted">Scenarios passing</p><p className="mt-0.5 text-2xl font-semibold tabular-nums text-ok">{passing}<span className="text-base font-normal text-muted"> / {scenarios.length}</span></p></div>
          <div className="rounded-xl border border-line bg-surface p-3"><p className="text-xs text-muted">Scenarios not passing</p><p className={`mt-0.5 text-2xl font-semibold tabular-nums ${scenarios.length - passing ? 'text-bad' : 'text-muted'}`}>{scenarios.length - passing}</p></div>
          <Link href="/validation?show=ACTIVE#defects" className="rounded-xl border border-line bg-surface p-3 transition hover:border-brand/40"><p className="text-xs text-muted">Defects needing work</p><p className="mt-0.5 text-2xl font-semibold tabular-nums text-warn">{needWork.length}</p>{serious > 0 && <p className="text-xs text-bad">{serious} serious</p>}</Link>
          <Link href="/validation?show=RETEST#defects" className="rounded-xl border border-line bg-surface p-3 transition hover:border-brand/40"><p className="text-xs text-muted">Waiting for a retest</p><p className="mt-0.5 text-2xl font-semibold tabular-nums text-brand">{all.filter((d) => d.status === 'RESOLVED').length}</p></Link>
        </div>

        <Card title="Scenarios" icon={FlaskConical} action={summary.ok ? <span className="text-xs text-muted">latest run of each · {summary.data.checks} checks in all</span> : undefined}>
          {!summary.ok ? <ApiError result={summary} what="validation runs" /> : scenarios.length === 0 ? <Empty>No scenario has been run yet. Runs are recorded when the scenarios are run with RECORD_RUNS=1.</Empty> : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {scenarios.map((r) => {
                const total = r.passed + r.failed;
                const ok = r.status === 'PASSED';
                return (
                  <li key={r.id} className={`rounded-xl border p-3 ${ok ? 'border-line' : 'border-bad/40 bg-bad/5'}`}>
                    <div className="flex items-start gap-2.5">
                      {ok ? <CircleCheck aria-label="passed" className="mt-0.5 h-5 w-5 shrink-0 text-ok" /> : <CircleX aria-label="did not pass" className="mt-0.5 h-5 w-5 shrink-0 text-bad" />}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium leading-snug">{scenarioName(r.title)}</p>
                        <p className="mt-0.5 text-xs text-muted">{r.scenarioKey.toUpperCase()} · <TimeAgo at={r.createdAt} /></p>
                      </div>
                    </div>
                    <div className="mt-2.5">
                      <div className="flex justify-between text-xs text-muted"><span>{r.passed} of {total} checks passed</span>{r.dataClassification !== 'SIMULATED' && <Classification value={r.dataClassification} />}</div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-inset"><div className={`h-full rounded-full ${ok ? 'bg-ok' : 'bg-bad'}`} style={{ width: `${total ? (r.passed / total) * 100 : 0}%` }} /></div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div id="defects">
          <Card
            title="Defects"
            icon={Bug}
            action={
              <nav aria-label="Show" className="flex flex-wrap gap-1 rounded-lg bg-inset p-1 text-xs">
                {FILTERS.map((f) => <Link key={f.key} href={`/validation?show=${f.key}#defects`} aria-current={filter.key === f.key ? 'page' : undefined} className={`rounded-md px-2.5 py-1 ${filter.key === f.key ? 'bg-surface font-medium text-brand shadow-sm' : 'text-muted hover:text-ink'}`}>{f.label} <span className="text-subtle">{all.filter((d) => f.match(d.status)).length}</span></Link>)}
              </nav>
            }
          >
            {!defects.ok ? <ApiError result={defects} what="defects" /> : list.length === 0 ? <Empty>{all.length ? 'Nothing here.' : 'No defect reported. Use “Report a Defect” when something goes wrong.'}</Empty> : (
              <ul className="space-y-3">
                {list.map((d) => {
                  const sev = SEVERITY[d.severity] ?? SEVERITY.LOW!;
                  const st = STATUS[d.status] ?? { label: d.status, badge: d.status };
                  const retests = passedRuns.filter((r) => r.createdAt > d.updatedAt);
                  const retest = d.retestRunId ? scenarios.find((r) => r.id === d.retestRunId) : undefined;
                  const fix = (
                    <Move defect={d} to="RESOLVED" label="Mark as fixed" title="Mark as Fixed" help="It then waits for a scenario to pass before it counts as confirmed." primary>
                      <Field label="What was changed?"><textarea name="resolution" required rows={2} className={inputCls} /></Field>
                    </Move>
                  );
                  const close = [
                    <Move key="w" defect={d} to="WONT_FIX" label="Won't fix" title="Won't Fix" help="Close it without a fix."><Field label="Why not?"><input name="resolution" required className={inputCls} /></Field></Move>,
                    <Move key="d" defect={d} to="DUPLICATE" label="Duplicate" title="Mark as Duplicate" help="It is the same as another defect."><Field label="Which defect is it the same as?"><input name="resolution" required className={inputCls} placeholder="e.g. Same as #12" /></Field></Move>,
                  ];
                  const actions = !canMove ? null
                    : d.status === 'OPEN' ? <><Move defect={d} to="IN_PROGRESS" label="Start work" title="Start Work" help="Let others know someone is on it." primary />{fix}{close}</>
                    : d.status === 'IN_PROGRESS' ? <>{fix}<Move defect={d} to="OPEN" label="Back to open" title="Back to Open" help="Nobody is working on it for now." />{close}</>
                    : d.status === 'RESOLVED' ? <>
                        {retests.length > 0
                          ? <Move defect={d} to="VERIFIED" label="Confirm fixed" title="Confirm Fixed" help="Pick the scenario run that proves the fix." primary>
                              <Field label="Passing run after the fix"><select name="retestRunId" required className={inputCls}>{retests.map((r) => <option key={r.id} value={r.id}>{scenarioName(r.title)} · {fmtDate(r.createdAt)}</option>)}</select></Field>
                            </Move>
                          : <span className="text-xs text-muted">Run the scenarios again to confirm the fix.</span>}
                        <Move defect={d} to="OPEN" label="Reopen" title="Reopen" help="The fix did not work." />
                      </>
                    : d.status !== 'VERIFIED' ? <Move defect={d} to="OPEN" label="Reopen" title="Reopen" help="Put it back on the list to be worked on." />
                    : null;
                  return (
                    <li key={d.id} className="relative overflow-hidden rounded-xl border border-line p-4 pl-5">
                      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${sev.bar}`} />
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium"><span className="text-muted">#{d.number}</span> {d.title}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                            <span>{CATEGORY[d.category] ?? d.category}</span>
                            {d.affectedArea && <span className="inline-flex items-center gap-1"><MapPin aria-hidden className="h-3 w-3" />{d.affectedArea}</span>}
                            {d.foundIn && <span>noticed in {d.foundIn}</span>}
                            <span>reported <TimeAgo at={d.createdAt} /></span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5"><Badge status={sev.badge} label={sev.label} title={sev.help} /><Badge status={st.badge} label={st.label} /></div>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm text-soft">{d.description}</p>
                      {d.resolution && <p className="mt-2 rounded-lg bg-inset p-2 text-sm"><span className="text-muted">{d.status === 'WONT_FIX' ? 'Why not fixed: ' : d.status === 'DUPLICATE' ? 'Duplicate of: ' : 'What was changed: '}</span>{d.resolution}</p>}
                      {d.status === 'VERIFIED' && <p className="mt-2 text-sm text-ok">Confirmed by a passing run{retest ? <>: {scenarioName(retest.title)}</> : ''}.</p>}
                      {actions && <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">{actions}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
