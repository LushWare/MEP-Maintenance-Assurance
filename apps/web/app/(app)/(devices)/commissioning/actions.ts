'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';
import { checkLabel } from '@/lib/commissioning-words';

const s = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const n = (f: FormData, k: string) => (s(f, k) === '' ? undefined : Number(s(f, k)));

/** Accept or reject a commissioning record (not by its performer; a FAILED one is never accepted). */
export async function verifyCommissioning(recordId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/telemetry/v1/commissioning/${encodeURIComponent(recordId)}/verify`, { method: 'POST', body: { decision: s(form, 'decision'), comment: s(form, 'comment') || undefined } });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/commissioning');
  revalidatePath('/devices', 'layout');
  return { ok: true, message: s(form, 'decision') === 'ACCEPTED' ? 'Accepted: the point is commissioned' : 'Rejected' };
}

/**
 * Commissions a data point against what was read in the last window, with an optional reference
 * reading from a calibrated instrument. The allowed difference comes only from the stated sensor
 * accuracy and the stated instrument uncertainty.
 */
export async function commissionPoint(_: ActionState, form: FormData): Promise<ActionState> {
  const value = n(form, 'referenceValue');
  const body = {
    windowSeconds: n(form, 'windowSeconds'),
    notes: s(form, 'notes') || undefined,
    evidence: s(form, 'evidenceRef') ? [{ kind: s(form, 'evidenceKind') || 'PHOTO', ref: s(form, 'evidenceRef') }] : [],
    ...(value !== undefined ? {
      reference: {
        value, unit: s(form, 'referenceUnit'), measuredAt: new Date(s(form, 'referenceAt') || Date.now()).toISOString(),
        instrument: { kind: s(form, 'instrumentKind'), serialNumber: s(form, 'instrumentSerial'), calibrationValidUntil: s(form, 'instrumentCalUntil') ? new Date(s(form, 'instrumentCalUntil')).toISOString() : undefined, uncertainty: n(form, 'instrumentUncertainty') ?? null },
      },
    } : {}),
  };
  const r = await api<{ id: string; result: string; checks: { key: string; status: string; detail: string }[] }>(`/api/telemetry/v1/data-points/${encodeURIComponent(s(form, 'dataPointId'))}/commissioning`, { method: 'POST', body });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath('/commissioning');
  revalidatePath('/devices', 'layout');
  const blocking = r.data.checks.filter((c) => c.status === 'FAIL' || c.status === 'MISSING').map((c) => `${checkLabel(c.key)} (${c.detail})`);
  return { ok: r.data.result === 'PASSED', message: r.data.result === 'PASSED' ? 'All checks passed. A second person now verifies it on the Sensor Commissioning page.' : `Some checks failed: ${blocking.join('; ')}. Fix them and commission the point again.` };
}
