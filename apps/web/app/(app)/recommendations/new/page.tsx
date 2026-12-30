import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { ApiError, Card, Field, inputCls, PageHeader } from '@/components/ui';
import { niceLabel } from '@/components/recommendation-ui';
import { api } from '@/lib/api';
import { hasRole, requireSession } from '@/lib/session';
import type { AssetRow } from '@/lib/types';
import { raiseRecommendation } from '../actions';

export const metadata = { title: 'Raise a recommendation' };

const OUTCOMES = ['MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW'];
const PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];

export default async function NewRecommendationPage(props: PageProps<'/recommendations/new'>) {
  const session = await requireSession();
  const sp = await props.searchParams;
  const assetId = typeof sp.assetId === 'string' ? sp.assetId : '';
  const anomalyId = typeof sp.anomalyId === 'string' ? sp.anomalyId : '';
  const assets = await api<AssetRow[]>('/api/asset/v1/assets');
  const canRaise = hasRole(session, 'TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER');
  return (
    <>
      <PageHeader
        title="Raise a recommendation"
        subtitle="A recommendation written by a person. It is decided by someone else: a maintenance supervisor, or an HVAC engineer for an engineering review or when it is written from a knowledge answer (AI-assisted). The engine still assesses priority, possible causes and matching procedures."
        action={<Link href="/recommendations" className="text-sm text-brand hover:underline">Recommendation centre</Link>}
      />
      {!canRaise ? <Card><p className="text-sm">A technician, maintenance supervisor or HVAC engineer raises recommendations.</p></Card> : !assets.ok ? <ApiError result={assets} what="assets" /> : (
        <Card>
          <ActionForm action={raiseRecommendation} submitLabel="Raise recommendation" className="grid max-w-2xl gap-3">
            <Field label="Equipment">
              <select name="assetId" required defaultValue={assetId} className={`${inputCls} w-full`}>
                <option value="">Choose…</option>
                {assets.data.map((a) => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}
              </select>
            </Field>
            <Field label="Anomaly (optional)" hint="The anomaly this is about, if any: its evidence, severity and possible causes are recorded with the recommendation.">
              <input name="anomalyId" defaultValue={anomalyId} className={`${inputCls} w-full font-mono text-xs`} />
            </Field>
            <Field label="Component id (optional)"><input name="componentId" className={`${inputCls} w-full font-mono text-xs`} /></Field>
            <Field label="Recommended outcome">
              <select name="outcome" required defaultValue="MANUAL_INSPECTION" className={`${inputCls} w-full`}>{OUTCOMES.map((o) => <option key={o} value={o}>{niceLabel(o)}</option>)}</select>
            </Field>
            <Field label="Requirement key" hint="Required for planned or urgent maintenance: the requirement (and so the procedure) that says what the work is.">
              <input name="requirementKey" className={`${inputCls} w-full font-mono text-xs`} placeholder="e.g. AHU.REQ.FILTER_INSPECT_REPLACE" />
            </Field>
            <Field label="Identified condition"><input name="title" required minLength={5} maxLength={300} className={`${inputCls} w-full`} /></Field>
            <Field label="Why the action is needed"><textarea name="explanation" required minLength={10} rows={4} className={`${inputCls} w-full`} /></Field>
            <Field label="Priority (optional)" hint="Leave empty to have it assessed. Setting it needs a reason.">
              <div className="flex gap-2">
                <select name="priority" defaultValue="" className={inputCls}><option value="">assess</option>{PRIORITIES.map((x) => <option key={x} value={x}>{niceLabel(x)}</option>)}</select>
                <input name="priorityReason" placeholder="Reason" className={`${inputCls} flex-1`} />
              </div>
            </Field>
            <Field label="Knowledge answer id (optional)" hint="A stored answer from the knowledge assistant this recommendation is written from. Makes it AI-assisted: an HVAC engineer must approve it.">
              <input name="knowledgeAnswerId" className={`${inputCls} w-full font-mono text-xs`} />
            </Field>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
