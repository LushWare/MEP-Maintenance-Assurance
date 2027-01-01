import { raiseRecommendation } from '@/app/(app)/(conditions)/recommendations/actions';
import { ModalForm } from './modal';
import { niceLabel } from './recommendation-ui';
import { Field, inputCls } from './ui';

const OUTCOMES = ['MANUAL_INSPECTION', 'PLANNED_MAINTENANCE', 'URGENT_MAINTENANCE', 'ENGINEERING_REVIEW'];
const PRIORITIES = ['ROUTINE', 'LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];

/**
 * "Add New Recommendation" popup: a recommendation written by a person, decided by someone else.
 * Give `assets` to choose the equipment, or `asset` to fix it (e.g. from an anomaly).
 */
export function RecommendationModal({ assets, asset, anomalyId, triggerLabel = 'Add New Recommendation', triggerClassName }: {
  assets?: { id: string; assetTag: string; name: string }[];
  asset?: { id: string; label: string };
  anomalyId?: string;
  triggerLabel?: string;
  triggerClassName?: string;
}) {
  return (
    <ModalForm
      wide
      triggerLabel={triggerLabel}
      triggerClassName={triggerClassName}
      title="Add New Recommendation"
      description="Someone else decides it: a maintenance supervisor, or an HVAC engineer for an engineering review or when it is written from a knowledge answer. The engine still assesses priority, possible causes and matching procedures."
      action={raiseRecommendation}
      submitLabel="Raise recommendation"
    >
      {asset ? (
        <>
          <input type="hidden" name="assetId" value={asset.id} />
          <p className="text-sm"><span className="text-muted">Equipment:</span> <b>{asset.label}</b></p>
        </>
      ) : (
        <Field label="Equipment">
          <select name="assetId" required defaultValue="" className={inputCls}>
            <option value="" disabled>Choose…</option>
            {(assets ?? []).map((a) => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}
          </select>
        </Field>
      )}
      {anomalyId ? <input type="hidden" name="anomalyId" value={anomalyId} /> : null}
      <Field label="What was found"><input name="title" required minLength={5} maxLength={300} placeholder="For example: final filter DP rising faster than usual" className={inputCls} /></Field>
      <Field label="Why the action is needed"><textarea name="explanation" required minLength={10} rows={3} className={inputCls} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Recommended action">
          <select name="outcome" required defaultValue="MANUAL_INSPECTION" className={inputCls}>{OUTCOMES.map((o) => <option key={o} value={o}>{niceLabel(o)}</option>)}</select>
        </Field>
        <Field label="Priority" hint="Leave on 'Assess' to have it worked out.">
          <select name="priority" defaultValue="" className={inputCls}><option value="">Assess</option>{PRIORITIES.map((x) => <option key={x} value={x}>{niceLabel(x)}</option>)}</select>
        </Field>
      </div>
      <Field label="Reason for the priority" hint="Needed only when you set a priority."><input name="priorityReason" className={inputCls} /></Field>
      <details>
        <summary className="cursor-pointer text-xs text-brand">More (technical)</summary>
        <div className="mt-3 space-y-3">
          <Field label="Requirement key" hint="Needed for planned or urgent maintenance: the requirement (and so the procedure) that says what the work is."><input name="requirementKey" placeholder="e.g. AHU.REQ.FILTER_INSPECT_REPLACE" className={`${inputCls} font-mono text-xs`} /></Field>
          {!anomalyId && <Field label="Anomaly id (optional)"><input name="anomalyId" className={`${inputCls} font-mono text-xs`} /></Field>}
          <Field label="Component id (optional)"><input name="componentId" className={`${inputCls} font-mono text-xs`} /></Field>
          <Field label="Knowledge answer id (optional)" hint="Makes it AI-assisted: an HVAC engineer must approve it."><input name="knowledgeAnswerId" className={`${inputCls} font-mono text-xs`} /></Field>
        </div>
      </details>
    </ModalForm>
  );
}
