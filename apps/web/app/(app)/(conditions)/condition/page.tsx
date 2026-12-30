import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { commentInputCls, ConditionRow, FilterBar, ListPanel, Meta, nice, RowList, titleCase, ScopeBanner, SeveritySummary, TimeAgo } from '@/components/condition-ui';
import { ApiError, Badge, Chip, Empty, PageHeader, smallGhostCls } from '@/components/ui';
import { api } from '@/lib/api';
import { resolveScope, scopedList } from '@/lib/condition-scope';
import { hasRole, requireSession } from '@/lib/session';
import { anomalyStatusWords, categoryWords, confidenceWords, detectionWords, reviewWords } from '@/lib/condition-words';
import { anomalyTitle, isInstrumentation, type Anomaly, type AssetRow } from '@/lib/types';
import { acknowledge } from './actions';

export const metadata = { title: 'Anomalies' };

const CATEGORIES = ['TEMPERATURE', 'HUMIDITY', 'PRESSURE', 'DIFFERENTIAL_PRESSURE', 'VIBRATION', 'ELECTRICAL', 'FLOW', 'PERFORMANCE_DEGRADATION', 'OPERATING_BEHAVIOUR', 'MAINTENANCE_DUE', 'EQUIPMENT_EVENT', 'SENSOR_FAULT', 'COMMUNICATION_FAULT', 'DATA_QUALITY', 'UNKNOWN_CONDITION'];
const STATUSES = ['ACTIVE', 'ACKNOWLEDGED', 'CLEARED', 'RESOLVED_BY_MAINTENANCE', 'DISMISSED'];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const opts = (all: string, values: string[], w: (v: string) => string) => [{ value: '', label: all }, ...values.map((v) => ({ value: v, label: w(v) }))];
const confidenceTone = (c: string) => (c === 'HIGH' ? 'ok' : c === 'MEDIUM' ? 'warn' : 'bad') as 'ok' | 'warn' | 'bad';

export default async function AnomaliesPage(props: PageProps<'/condition'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const f = { kind: one(sp.kind), category: one(sp.category), severity: one(sp.severity), status: one(sp.status), confidence: one(sp.confidence), review: one(sp.review) };
  const assets = await api<AssetRow[]>('/api/asset/v1/assets');
  const scope = await resolveScope(sp, assets);
  const sc = scope?.params ?? {};
  const link = (over: Partial<typeof f> = {}) => {
    const q = new URLSearchParams(Object.entries({ ...sc, ...f, ...over }).filter(([, v]) => v)).toString();
    return q ? `/condition?${q}` : '/condition';
  };
  const current = Object.values(f).some(Boolean);
  // Severity tiles count everything else filtered, so they stay meaningful while one severity is picked.
  const [anomalies, all] = await Promise.all([
    scopedList<Anomaly>('/api/monitoring/v1/anomalies', f, scope),
    f.severity ? scopedList<Anomaly>('/api/monitoring/v1/anomalies', { ...f, severity: '' }, scope) : null,
  ]);
  const totals = (all ?? anomalies);
  const counts = totals.ok ? totals.data.reduce<Record<string, number>>((m, a) => ({ ...m, [a.severity]: (m[a.severity] ?? 0) + 1 }), {}) : {};
  const assetName = new Map(assets.ok ? assets.data.map((a) => [a.id, a.name]) : []);
  const canAck = hasRole(session, 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER');

  return (
    <>
      <PageHeader hideTitle title="Anomalies" subtitle="Problems found in equipment readings, and problems with the sensors themselves. A problem only clears when readings show it has gone, never just because data stopped coming in." />
      <ScopeBanner scope={scope} clearHref="/condition" />
      {totals.ok && (
        <SeveritySummary
          counts={counts}
          current={f.severity}
          hrefFor={(s) => link({ severity: s })}
          extra={[
            { label: 'Sensor Problems', value: totals.data.filter(isInstrumentation).length, tone: 'warn' },
            { label: 'Not Reviewed', value: totals.data.filter((a) => !a.reviewOutcome).length, tone: 'neutral' },
          ]}
        />
      )}
      <ListPanel
        title={f.status ? `Problems: ${titleCase(anomalyStatusWords(f.status))}` : 'Open Problems'}
        count={anomalies.ok ? anomalies.data.length : undefined}
        toolbar={
          <FilterBar
            clearHref={link({ kind: '', category: '', severity: '', status: '', confidence: '', review: '' })}
            active={current}
            hidden={{ ...sc, severity: f.severity }}
            fields={[
              { name: 'status', label: 'Show', value: f.status, options: opts('Open', STATUSES, anomalyStatusWords) },
              { name: 'kind', label: 'About', value: f.kind, options: [{ value: '', label: 'Anything' }, { value: 'equipment', label: 'The equipment' }, { value: 'instrumentation', label: 'A sensor or connection' }] },
              { name: 'category', label: 'Type', value: f.category, options: opts('Any type', CATEGORIES, categoryWords) },
              { name: 'confidence', label: 'Evidence', value: f.confidence, options: opts('Any', ['HIGH', 'MEDIUM', 'LOW'], confidenceWords) },
              { name: 'review', label: 'Reviewed', value: f.review, options: opts('Any', ['UNREVIEWED', 'CONFIRMED', 'INCONCLUSIVE', 'FALSE_POSITIVE'], reviewWords) },
            ]}
          />
        }
      >
        {!anomalies.ok ? <div className="p-5"><ApiError result={anomalies} what="anomalies" /></div> : anomalies.data.length === 0 ? <Empty>Nothing here. No problems match.</Empty> : (
          <RowList>
            {anomalies.data.map((a) => (
              <ConditionRow
                key={a.id}
                severity={a.severity}
                href={`/condition/anomalies/${a.id}`}
                title={anomalyTitle(a)}
                when={<TimeAgo at={a.raisedAt} prefix="raised" />}
                meta={<Meta parts={[
                  <Link key="asset" href={`/assets/${a.assetId}`} className="text-brand hover:underline">{assetName.get(a.assetId) ?? 'equipment'}</Link>,
                  <TimeAgo key="since" at={a.conditionSince} prefix="started" />,
                  a.detectionCount > 1 && `seen ${a.detectionCount} times`,
                ]} />}
                description={a.explanation}
                status={<>
                  <Badge status={a.status} label={anomalyStatusWords(a.status)} />
                  {a.dataUnknownSince && <Badge status="UNKNOWN" label="no recent readings" title={`No data since ${new Date(a.dataUnknownSince).toLocaleString()}`} />}
                  {a.reviewOutcome && <Badge status={a.reviewOutcome} label={reviewWords(a.reviewOutcome)} />}
                </>}
                tags={<>
                  <Chip tone={isInstrumentation(a) ? 'info' : 'accent'}>{categoryWords(a.category)}</Chip>
                  <Chip>{detectionWords(a.detectionMethod)}</Chip>
                  {a.confidence && <Chip tone={confidenceTone(a.confidence)}>{confidenceWords(a.confidence).toLowerCase()}</Chip>}
                  {a.occurrence > 1 && <Chip tone="warn">happened {a.occurrence} times</Chip>}
                </>}
                action={a.status === 'ACTIVE' && canAck && (
                  <ActionForm action={acknowledge.bind(null, a.id)} submitLabel="Mark as seen" submitClassName={smallGhostCls} className="flex flex-wrap items-center gap-2">
                    <input name="comment" placeholder="Note (optional)" aria-label="Note" className={commentInputCls} />
                  </ActionForm>
                )}
              />
            ))}
          </RowList>
        )}
      </ListPanel>
    </>
  );
}
