import type { TemplateRow } from '@/lib/types';
import { Field, inputCls } from './ui';

/** Fields of the "add asset from template" form. The facility is fixed by the caller (hidden input). */
export function AssetFormFields({ facilityId, templates }: { facilityId: string; templates: TemplateRow[] }) {
  const options = templates.flatMap((t) => t.versions.map((v) => ({ t, v })));
  const configOptions = [...new Map(options.flatMap(({ v }) => v.configurationOptions.map((o) => [o.key, o]))).values()];
  return (
    <>
      <input type="hidden" name="facilityId" value={facilityId} />
      <Field label="Template">
        <select name="template" className={inputCls}>
          {options.map(({ t, v }) => <option key={v.id} value={`${t.templateKey}@${v.version}`}>{t.name} · v{v.version} ({v.status}{v.illustrative ? ', illustrative' : ''})</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Asset tag"><input name="assetTag" required className={inputCls} placeholder="AHU-01" /></Field>
        <Field label="Name"><input name="name" required className={inputCls} /></Field>
      </div>
      <Field label="FSM equipment id" hint="The equipment record in the FSM (crm.equipment.id)"><input name="fsmEquipmentId" required className={inputCls} /></Field>
      <Field label="Criticality">
        <select name="criticality" className={inputCls} defaultValue=""><option value="">Not assessed</option>{['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((c) => <option key={c}>{c}</option>)}</select>
      </Field>
      {configOptions.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Configuration options</summary>
          <p className="my-2 text-xs text-muted">Leave blank to use the template default. Options that do not belong to the chosen template are rejected.</p>
          <div className="space-y-2">
            {configOptions.map((o) => (
              <Field key={o.key} label={o.label}>
                <select name={`cfg.${o.key}`} className={inputCls} defaultValue=""><option value="">Default{o.default ? ` (${o.default})` : ''}</option>{o.values.map((v) => <option key={v}>{v}</option>)}</select>
              </Field>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
