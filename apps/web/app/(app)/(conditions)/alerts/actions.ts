'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const done = (id: string, message: string): ActionState => {
  revalidatePath('/alerts');
  revalidatePath(`/alerts/${id}`);
  return { ok: true, message };
};
const text = (form: FormData, k: string) => String(form.get(k) ?? '').trim();

export async function acknowledgeAlert(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/alerts/${id}/acknowledge`, { method: 'POST', body: { comment: text(form, 'comment') || undefined } });
  return r.ok ? done(id, 'Acknowledged') : { ok: false, message: r.message };
}

export async function assignAlert(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const target = text(form, 'target');
  const [kind, value] = target.split(':', 2);
  if (!value) return { ok: false, message: 'Choose a person or a role' };
  const r = await api(`/api/monitoring/v1/alerts/${id}/assign`, { method: 'POST', body: { ...(kind === 'role' ? { role: value } : { userId: value }), note: text(form, 'note') || undefined } });
  return r.ok ? done(id, 'Assigned') : { ok: false, message: r.message };
}

export async function takeAlert(id: string, userId: string): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/alerts/${id}/assign`, { method: 'POST', body: { userId } });
  return r.ok ? done(id, 'Assigned to you') : { ok: false, message: r.message };
}

export async function commentAlert(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/alerts/${id}/comments`, { method: 'POST', body: { text: text(form, 'text') } });
  return r.ok ? done(id, 'Comment added') : { ok: false, message: r.message };
}

export async function escalateAlert(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const notifyRoles = form.getAll('notifyRoles').map(String);
  if (!notifyRoles.length) return { ok: false, message: 'Choose who to escalate to' };
  const r = await api(`/api/monitoring/v1/alerts/${id}/escalate`, { method: 'POST', body: { reason: text(form, 'reason'), notifyRoles } });
  return r.ok ? done(id, 'Escalated') : { ok: false, message: r.message };
}

export async function resolveAlert(id: string): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/alerts/${id}/resolve`, { method: 'POST', body: {} });
  return r.ok ? done(id, 'Resolved') : { ok: false, message: r.message };
}

export async function closeAlert(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const r = await api(`/api/monitoring/v1/alerts/${id}/close`, { method: 'POST', body: { note: text(form, 'note') } });
  return r.ok ? done(id, 'Closed') : { ok: false, message: r.message };
}

export async function savePolicy(_: ActionState, form: FormData): Promise<ActionState> {
  let document: unknown;
  try {
    document = JSON.parse(text(form, 'document'));
  } catch (e) {
    return { ok: false, message: `The policy is not valid JSON: ${(e as Error).message}` };
  }
  const r = await api<{ version: number; rescheduled: number }>('/api/monitoring/v1/alert-policy', { method: 'POST', body: { document, changeNote: text(form, 'changeNote') } });
  if (!r.ok) {
    const issues = (r.details as { issues?: string[] } | null)?.issues;
    return { ok: false, message: issues?.length ? `${r.message}: ${issues.join('; ')}` : r.message };
  }
  revalidatePath('/alerts');
  revalidatePath('/alerts/policy');
  return { ok: true, message: `Policy version ${r.data.version} saved; ${r.data.rescheduled} unresolved alert(s) rescheduled` };
}

/** Phase 5: assess the contextual priority now. */
export async function assessAlertContext(id: string, _: ActionState): Promise<ActionState> {
  const r = await api<{ contextPriority?: string; reason?: string }>(`/api/monitoring/v1/alerts/${encodeURIComponent(id)}/context`, { method: 'POST' });
  if (!r.ok) return { ok: false, message: r.message };
  revalidatePath(`/alerts/${id}`);
  return { ok: true, message: r.data.contextPriority ? `Contextual priority ${r.data.contextPriority}` : r.data.reason ?? 'Not assessed' };
}

const LEVELS = ['CRITICAL', 'WARNING', 'INFO'] as const;
/** Minutes typed in a form field, as whole seconds; blank or 0 means "off". */
const minutesField = (form: FormData, k: string): number | undefined => {
  const v = Number(text(form, k));
  return text(form, k) && Number.isFinite(v) && v > 0 ? Math.round(v * 60) : undefined;
};

/** Builds the alert policy document from the plain form on the policy page. */
export async function saveAlertPolicyFromForm(_: ActionState, form: FormData): Promise<ActionState> {
  const severities: Record<string, unknown> = {};
  for (const s of LEVELS) {
    if (!form.get(`${s}.on`)) continue;
    const escalation = [1, 2]
      .map((n) => ({ afterSeconds: minutesField(form, `${s}.esc${n}`), notifyRoles: form.getAll(`${s}.esc${n}Roles`).map(String) }))
      .filter((e) => e.afterSeconds && e.notifyRoles.length);
    severities[s] = {
      notifyRoles: form.getAll(`${s}.roles`).map(String),
      ...(minutesField(form, `${s}.reminder`) ? { reminderIntervalSeconds: minutesField(form, `${s}.reminder`) } : {}),
      ...(minutesField(form, `${s}.repeat`) ? { suppressRepeatWithinSeconds: minutesField(form, `${s}.repeat`) } : {}),
      ...(escalation.length ? { escalation } : {}),
    };
  }
  const r = await api<{ version: number; rescheduled: number }>('/api/monitoring/v1/alert-policy', { method: 'POST', body: { document: { severities }, changeNote: text(form, 'changeNote') } });
  if (!r.ok) {
    const issues = (r.details as { issues?: string[] } | null)?.issues;
    return { ok: false, message: issues?.length ? `${r.message}: ${issues.join('; ')}` : r.message };
  }
  revalidatePath('/alerts');
  revalidatePath('/alerts/policy');
  return { ok: true, message: `Saved as version ${r.data.version}. It now applies to ${r.data.rescheduled} open alert(s).` };
}
