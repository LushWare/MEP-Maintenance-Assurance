import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, FlaskConical, HelpCircle, RotateCcw, ShieldAlert } from 'lucide-react';
import { ClassificationBadge, RateBar, type EffectivenessGroup } from '@/components/outcome-ui';
import { ApiError, Badge, Card, Empty, fmtDate, inputCls, PageHeader, StatCard, Table, Td } from '@/components/ui';
import { api } from '@/lib/api';
import { requireSession } from '@/lib/session';
import type { Facility } from '@/lib/types';

export const metadata = { title: 'Maintenance assurance' };

interface Dashboard {
  scope: { from: string; to: string; records: number };
  overview: {
    open: number; awaitingExecution: number; awaitingVerification: number; pendingMeasurements: number; inconclusive: number; pendingEngineeringReview: number;
    readyToFinalize: number; finalized: number; reopened: number; byClassification: Record<string, number>; byFinalOutcome: Record<string, number>;
  };
  exceptions: { open: number; blocking: number; byCategory: Record<string, number> };
  effectiveness: {
    note: string;
    byEquipmentType: EffectivenessGroup[]; byProcedure: EffectivenessGroup[]; byAsset: EffectivenessGroup[];
    improvements: { parameterKey: string; unit: string; samples: number; medianPercent: number | null; medianAbsolute: number; percentSamples: number }[];
    trend: { month: string; SUCCESSFUL: number; PARTIALLY_SUCCESSFUL: number; UNSUCCESSFUL: number; total: number }[];
  };
  attention: { id: string; recordNumber: string; assetTag: string | null; procedure: string; classification: string | null; assuranceStatus: string; blockingExceptions: string[]; createdAt: string }[];
}

const nice = (s: string) => s.replaceAll('_', ' ').toLowerCase();
const fmt = (n: number | null) => (n === null ? '—' : String(+n.toFixed(2)));

function Effectiveness({ title, groups }: { title: string; groups: EffectivenessGroup[] }) {
  return (
    <Card title={title}>
      {groups.length === 0 ? <Empty>No finalized records in this period.</Empty> : (
        <Table head={['Group', 'Records', 'Successful', 'Partial', 'Unsuccessful', 'Overridden', 'Reopened', 'Repeat work']}>
          {groups.map((g) => (
            <tr key={g.key}>
              <Td className="font-medium">{g.label}{g.lowSample && <div className="text-xs text-warn">Small sample: read with care</div>}</Td>
              <Td>{g.records}</Td>
              <Td><RateBar rate={g.successful} tone="ok" /></Td>
              <Td><RateBar rate={g.partial} tone="warn" /></Td>
              <Td><RateBar rate={g.unsuccessful} tone="bad" /></Td>
              <Td><RateBar rate={g.overridden} tone="brand" /></Td>
              <Td><RateBar rate={g.reopened} tone="brand" /></Td>
              <Td><RateBar rate={g.repeatWork} tone="brand" /></Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

export default async function AssuranceDashboard(props: PageProps<'/assurance'>) {
  await requireSession();
  const sp = await props.searchParams;
  const one = (k: string) => (typeof sp[k] === 'string' ? (sp[k] as string) : '');
  const q = new URLSearchParams();
  for (const k of ['facilityId', 'equipmentType', 'from', 'to']) if (one(k)) q.set(k, one(k));
  q.set('minSample', '5');
  const [r, facilities] = await Promise.all([
    api<Dashboard>(`/api/assurance/v1/outcome-assurance/dashboard?${q}`),
    api<Facility[]>('/api/asset/v1/facilities'),
  ]);
  return (
    <>
      <PageHeader
        hideTitle
        title="Maintenance assurance"
        subtitle="Was the maintenance done, done properly, and did it work? Live records, outcomes and exceptions, and how effective maintenance has been. Figures are counts of final records with their sample size, never predictions."
        action={<div className="flex gap-3 text-sm"><Link href="/acceptance-criteria" className="text-brand hover:underline">Acceptance criteria</Link><Link href="/assurance/review-policy" className="text-brand hover:underline">Review policy</Link></div>}
      />
      <form className="mb-6 flex flex-wrap items-end gap-3 text-sm" method="get">
        <label className="flex flex-col gap-1"><span className="text-xs text-muted">Facility</span>
          <select name="facilityId" defaultValue={one('facilityId')} className={inputCls}><option value="">All</option>{facilities.ok && facilities.data.map((f) => <option key={f.id} value={f.id}>{f.code} · {f.name}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1"><span className="text-xs text-muted">Equipment type</span><input name="equipmentType" defaultValue={one('equipmentType')} placeholder="e.g. AHU" className={inputCls} /></label>
        <label className="flex flex-col gap-1"><span className="text-xs text-muted">From</span><input type="date" name="from" defaultValue={one('from')} className={inputCls} /></label>
        <label className="flex flex-col gap-1"><span className="text-xs text-muted">To</span><input type="date" name="to" defaultValue={one('to')} className={inputCls} /></label>
        <button className="rounded-lg border border-line px-3 py-2 hover:bg-inset">Apply</button>
      </form>
      {!r.ok ? <ApiError result={r} what="assurance dashboard" /> : (() => {
        const d = r.data;
        return (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Open records" value={d.overview.open} icon={ClipboardCheck} note={`${d.overview.awaitingExecution} awaiting work · ${d.overview.awaitingVerification} awaiting verification`} href="/records" />
              <StatCard label="Pending measurements" value={d.overview.pendingMeasurements} icon={Clock} tone="warn" note="Post-work observation or requested values" />
              <StatCard label="Inconclusive" value={d.overview.inconclusive} icon={HelpCircle} tone="warn" note="Outcome cannot be established yet" />
              <StatCard label="Pending engineering review" value={d.overview.pendingEngineeringReview} icon={FlaskConical} tone="brand" />
              <StatCard label="Ready to finalize" value={d.overview.readyToFinalize} icon={CheckCircle2} tone="ok" note="Verified and classified" />
              <StatCard label="Finalized" value={d.overview.finalized} icon={ShieldAlert} tone="neutral" note={Object.entries(d.overview.byFinalOutcome).map(([k, n]) => `${n} ${nice(k)}`).join(' · ') || 'none in period'} />
              <StatCard label="Open exceptions" value={d.exceptions.open} icon={AlertTriangle} tone={d.exceptions.blocking ? 'bad' : 'warn'} note={`${d.exceptions.blocking} blocking`} />
              <StatCard label="Reopened" value={d.overview.reopened} icon={RotateCcw} tone="neutral" />
            </div>

            <div className="grid gap-6 xl:grid-cols-3">
              <Card title="Needs attention" className="xl:col-span-2">
                {d.attention.length === 0 ? <Empty>Nothing needs attention.</Empty> : (
                  <Table head={['Record', 'Equipment', 'Procedure', 'Classification', 'Blocking exceptions', 'Opened']}>
                    {d.attention.map((a) => (
                      <tr key={a.id}>
                        <Td className="font-medium"><Link href={`/records/${a.id}/outcome`} className="text-brand hover:underline">{a.recordNumber}</Link></Td>
                        <Td>{a.assetTag ?? '—'}</Td>
                        <Td>{a.procedure}</Td>
                        <Td><ClassificationBadge value={a.classification} /></Td>
                        <Td className="text-xs">{a.blockingExceptions.map(nice).join(', ') || '—'}</Td>
                        <Td className="text-xs">{fmtDate(a.createdAt)}</Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>
              <Card title="Exceptions by category">
                {Object.keys(d.exceptions.byCategory).length === 0 ? <Empty>No open exceptions.</Empty> : (
                  <ul className="space-y-1 text-sm">{Object.entries(d.exceptions.byCategory).sort((a, b) => b[1] - a[1]).map(([k, n]) => <li key={k} className="flex justify-between gap-2"><span>{nice(k)}</span><span className="font-semibold">{n}</span></li>)}</ul>
                )}
              </Card>
            </div>

            <p className="text-xs text-muted">{d.effectiveness.note} Groups below 5 records are flagged.</p>
            <Effectiveness title="Effectiveness by equipment type" groups={d.effectiveness.byEquipmentType} />
            <Effectiveness title="Effectiveness by procedure" groups={d.effectiveness.byProcedure} />
            <div className="grid gap-6 xl:grid-cols-2">
              <Card title="Measured improvement (median)">
                {d.effectiveness.improvements.length === 0 ? <Empty>No comparable before/after measurements in final records.</Empty> : (
                  <Table head={['Parameter', 'Median change', 'Median %', 'Samples']}>
                    {d.effectiveness.improvements.map((i) => (
                      <tr key={`${i.parameterKey}-${i.unit}`}>
                        <Td className="font-medium">{i.parameterKey}</Td>
                        <Td>{fmt(i.medianAbsolute)} {i.unit}</Td>
                        <Td>{i.medianPercent === null ? '—' : `${fmt(i.medianPercent)}%`}<div className="text-xs text-muted">{i.percentSamples} with a % (zero baselines excluded)</div></Td>
                        <Td>{i.samples}</Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>
              <Card title="Outcomes by month">
                {d.effectiveness.trend.length === 0 ? <Empty>No finalized records in this period.</Empty> : (
                  <Table head={['Month', 'Successful', 'Partially', 'Unsuccessful', 'Total']}>
                    {d.effectiveness.trend.map((t) => (
                      <tr key={t.month}>
                        <Td className="font-medium">{t.month}</Td>
                        <Td>{t.SUCCESSFUL ? <Badge status="SUCCESSFUL" label={String(t.SUCCESSFUL)} /> : '0'}</Td>
                        <Td>{t.PARTIALLY_SUCCESSFUL ? <Badge status="PARTIALLY_SUCCESSFUL" label={String(t.PARTIALLY_SUCCESSFUL)} /> : '0'}</Td>
                        <Td>{t.UNSUCCESSFUL ? <Badge status="UNSUCCESSFUL" label={String(t.UNSUCCESSFUL)} /> : '0'}</Td>
                        <Td>{t.total}</Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>
            </div>
            <Effectiveness title="Equipment" groups={d.effectiveness.byAsset} />
          </div>
        );
      })()}
    </>
  );
}
