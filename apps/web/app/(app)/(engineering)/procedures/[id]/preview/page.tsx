import Link from 'next/link';
import { StepView } from '@/components/procedure-view';
import { ApiError, Badge, buttonCls, Card, Empty, inputCls, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { orgAssets } from '@/lib/org';
import type { ProcStep } from '@/lib/procedure-types';
import { requireSession } from '@/lib/session';
import type { AssetRow } from '@/lib/types';

export const metadata = { title: 'Procedure Preview' };

interface Preview {
  versionId: string; version: string; status: string; asset: { id: string; assetTag?: string } | null;
  configuration: Record<string, string>;
  configurationOptions: { key: string; label: string; values: string[]; default?: string; templateKey: string }[];
  sections: { key: string; title: string; phase: string; steps: ProcStep[] }[];
  stepCount: number; hiddenStepCount: number;
  output: {
    measurements: { measurementKey: string; title: string; unit: string; phase: string; required: boolean }[];
    evidence: { stepKey: string; kind: string; minCount: number; label: string }[];
    safety: { isolationRequired: boolean; lockoutTagoutRequired: boolean; permitsRequired: string[]; safetyGateSteps: string[] };
    competency: string[]; tools: string[];
    acceptanceCriteria: { criterionKey: string; label: string; kind: string; significance: string }[];
  };
  checklist: unknown[];
  readiness: { issuable: boolean; gaps: { kind: string; key: string; blocking: boolean; detail: string }[] } | null;
}
interface Head { document: { title?: string; equipmentTypes?: string[] }; procedure: { procedureKey: string } }

/** The inspection form a technician would get, for a chosen configuration or a real asset. */
export default async function ProcedurePreviewPage(props: PageProps<'/procedures/[id]/preview'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  await requireSession();
  const assetId = typeof sp.assetId === 'string' && sp.assetId ? sp.assetId : undefined;
  const cfg = Object.fromEntries(Object.entries(sp).filter(([k, val]) => k.startsWith('cfg.') && typeof val === 'string' && val).map(([k, val]) => [k.slice(4), val as string]));
  const query = assetId ? `?assetId=${encodeURIComponent(assetId)}` : Object.keys(cfg).length ? `?configuration=${encodeURIComponent(JSON.stringify(cfg))}` : '';
  const [head, preview, assets] = await Promise.all([
    api<Head>(`/api/assurance/v1/procedure-versions/${encodeURIComponent(id)}`),
    api<Preview>(`/api/assurance/v1/procedure-versions/${encodeURIComponent(id)}/preview${query}`),
    orgAssets(),
  ]);
  const title = head.ok ? head.data.document.title ?? head.data.procedure.procedureKey : 'Procedure';
  const types = head.ok ? head.data.document.equipmentTypes ?? [] : [];
  const assetList = assets.ok ? assets.data.filter((a) => types.includes(a.equipmentType)) : [];

  return (
    <>
      <PageHeader hideTitle title={`Preview · ${title}`} />
      <div className="mb-4 text-sm"><Link href={`/procedures/${id}`} className="text-brand">← {title}</Link></div>
      {!preview.ok ? <ApiError result={preview} what="preview" /> : (() => {
        const p = preview.data;
        return (
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card title={`Inspection Form · v${p.version}`}>
                <p className="mb-4 text-xs text-muted">
                  {p.stepCount} step(s){p.hiddenStepCount ? `, ${p.hiddenStepCount} hidden by this configuration` : ''}.{' '}
                  {p.status !== 'APPROVED' && 'This version is not published: work cannot be issued with it.'}
                </p>
                {p.sections.length === 0 ? <Empty>No step applies to this configuration.</Empty> : p.sections.map((s) => (
                  <section key={s.key} className="mb-5">
                    <h3 className="mb-2 text-sm font-semibold">{s.title} <span className="text-xs font-normal text-muted">{s.phase}</span></h3>
                    <ol className="space-y-2">{s.steps.map((st) => <StepView key={st.key} step={st} showCondition={false} />)}</ol>
                  </section>
                ))}
              </Card>
            </div>
            <div className="space-y-6">
              <Card title="Configuration">
                <form className="space-y-3 text-sm">
                  <label className="block">
                    <span className="mb-1 block font-medium">Asset</span>
                    <select name="assetId" defaultValue={assetId ?? ''} className={inputCls}>
                      <option value="">— choose options instead —</option>
                      {assetList.map((a) => <option key={a.id} value={a.id}>{a.assetTag} · {a.name}</option>)}
                    </select>
                  </label>
                  {p.configurationOptions.map((o) => (
                    <label key={`${o.templateKey}:${o.key}`} className="block">
                      <span className="mb-1 block font-medium">{o.label} <span className="font-mono text-xs text-muted">{o.key}</span></span>
                      <select name={`cfg.${o.key}`} defaultValue={p.configuration[o.key] ?? ''} className={inputCls} disabled={!!assetId}>
                        {o.values.map((val) => <option key={val}>{val}</option>)}
                      </select>
                    </label>
                  ))}
                  <button type="submit" className={buttonCls}>Show form</button>
                </form>
                {p.asset && <p className="mt-3 text-xs text-muted">Configuration of asset {p.asset.assetTag ?? p.asset.id}.</p>}
              </Card>

              {p.readiness && (
                <Card title="Readiness for This Asset">
                  <p className="mb-2 text-sm">{p.readiness.issuable ? <Badge status="APPROVED" label="engineering values in place" /> : <Badge status="REJECTED" label="blocked" />}</p>
                  {p.readiness.gaps.length === 0 ? <Empty>No gaps (apart from publication).</Empty> : (
                    <ul className="space-y-1 text-sm">{p.readiness.gaps.map((g) => <li key={`${g.kind}:${g.key}`} className={g.blocking ? 'text-bad' : 'text-warn'}>{g.kind} {g.key}: {g.detail}</li>)}</ul>
                  )}
                </Card>
              )}

              <Card title="What the Work Must Capture">
                <dl className="grid gap-2 text-sm">
                  <div><dt className="text-xs text-muted">Safety</dt><dd>Isolation {p.output.safety.isolationRequired ? 'yes' : 'no'} · LOTO {p.output.safety.lockoutTagoutRequired ? 'yes' : 'no'}{p.output.safety.permitsRequired.length ? ` · permits ${p.output.safety.permitsRequired.join(', ')}` : ''}</dd></div>
                  <div><dt className="text-xs text-muted">Measurements</dt><dd>{p.output.measurements.map((m) => `${m.title} (${m.unit}, ${m.phase})`).join('; ') || '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Evidence</dt><dd>{p.output.evidence.map((e) => `${e.label || e.kind} × ${e.minCount}`).join('; ') || '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Tools</dt><dd>{p.output.tools.join(', ') || '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Competency</dt><dd>{p.output.competency.join(', ') || '—'}</dd></div>
                  <div><dt className="text-xs text-muted">Acceptance</dt><dd>{p.output.acceptanceCriteria.map((c) => c.label).join('; ') || '—'}</dd></div>
                  <div><dt className="text-xs text-muted">FSM checklist</dt><dd>{p.checklist.length} task(s)</dd></div>
                </dl>
              </Card>
            </div>
          </div>
        );
      })()}
    </>
  );
}
