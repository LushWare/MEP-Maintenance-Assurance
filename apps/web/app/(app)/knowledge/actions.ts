'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionState } from '@/components/action-form';
import { api } from '@/lib/api';

const K = '/api/asset/v1/knowledge';
const D = '/api/asset/v1/documents';
const MAX_FILE = 20 * 1024 * 1024;

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === 'string' ? v.trim() : '';
};
const opt = (f: FormData, k: string) => str(f, k) || undefined;
/** Comma, space or newline separated list. */
const list = (f: FormData, k: string) => str(f, k).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

function refreshItem(id?: string) {
  revalidatePath('/knowledge');
  revalidatePath('/knowledge/search');
  if (id) revalidatePath(`/knowledge/${id}`);
}
function refreshDocument(id?: string) {
  revalidatePath('/knowledge/documents');
  if (id) revalidatePath(`/knowledge/documents/${id}`);
}

const problems = (details: unknown) => {
  const p = (details as { problems?: string[] } | undefined)?.problems;
  return Array.isArray(p) && p.length ? p : null;
};

async function call(path: string, method: string, body: unknown, done: string, refresh: () => void): Promise<ActionState> {
  const r = await api(path, { method, body });
  if (!r.ok) return { ok: false, message: problems(r.details)?.join('; ') ?? r.message };
  refresh();
  return { ok: true, message: done };
}

// ---------------------------------------------------------------- knowledge items

export async function createItem(_: ActionState, form: FormData): Promise<ActionState> {
  const r = await api<{ id: string }>(K, {
    method: 'POST',
    body: {
      knowledgeKey: str(form, 'knowledgeKey').toUpperCase(),
      category: str(form, 'category'),
      title: str(form, 'title'),
      summary: opt(form, 'summary'),
      body: opt(form, 'body'),
      equipmentTypes: list(form, 'equipmentTypes').map((x) => x.toUpperCase()),
      componentTypes: list(form, 'componentTypes').map((x) => x.toUpperCase()),
      parameterKeys: list(form, 'parameterKeys'),
      manufacturer: opt(form, 'manufacturer'),
      modelPattern: opt(form, 'modelPattern'),
    },
  });
  if (!r.ok) return { ok: false, message: r.message };
  refreshItem();
  redirect(`/knowledge/${r.data.id}`);
}

export async function updateItem(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}`, 'PATCH', {
    category: opt(form, 'category'),
    title: opt(form, 'title'),
    summary: str(form, 'summary'),
    body: str(form, 'body'),
    equipmentTypes: list(form, 'equipmentTypes').map((x) => x.toUpperCase()),
    componentTypes: list(form, 'componentTypes').map((x) => x.toUpperCase()),
    parameterKeys: list(form, 'parameterKeys'),
    manufacturer: str(form, 'manufacturer'),
    modelPattern: str(form, 'modelPattern'),
  }, 'Saved', () => refreshItem(id));
}

export async function addSource(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/sources`, 'POST', {
    referenceId: str(form, 'referenceId'), documentVersionId: opt(form, 'documentVersionId'), locator: opt(form, 'locator'), excerpt: opt(form, 'excerpt'),
  }, 'Source cited', () => refreshItem(id));
}

export async function removeSource(id: string, sourceId: string): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`, 'DELETE', undefined, 'Source removed', () => refreshItem(id));
}

export async function addLink(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/links`, 'POST', {
    fromType: str(form, 'fromType'), fromKey: str(form, 'fromKey'), fromLabel: opt(form, 'fromLabel'),
    relation: str(form, 'relation'),
    toType: str(form, 'toType'), toKey: str(form, 'toKey'), toLabel: opt(form, 'toLabel'), note: opt(form, 'note'),
  }, 'Relationship added', () => refreshItem(id));
}

export async function removeLink(id: string, linkId: string): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`, 'DELETE', undefined, 'Relationship removed', () => refreshItem(id));
}

export async function submitItem(id: string): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/submit`, 'POST', {}, 'Submitted for review', () => refreshItem(id));
}

export async function withdrawItem(id: string): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/withdraw`, 'POST', {}, 'Withdrawn to draft', () => refreshItem(id));
}

export async function decideItem(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/decision`, 'POST', { decision, comment: opt(form, 'comment') }, decision === 'APPROVED' ? 'Approved' : 'Rejected', () => refreshItem(id));
}

export async function archiveItem(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/archive`, 'POST', { reason: str(form, 'reason') }, 'Archived', () => refreshItem(id));
}

export async function confirmReviewed(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${K}/${encodeURIComponent(id)}/review`, 'POST', { reason: str(form, 'reason') }, 'Review recorded', () => refreshItem(id));
}

export async function newVersion(id: string): Promise<ActionState> {
  const r = await api<{ id: string }>(`${K}/${encodeURIComponent(id)}/versions`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  refreshItem(id);
  redirect(`/knowledge/${r.data.id}`);
}

export async function adoptItem(id: string): Promise<ActionState> {
  const r = await api<{ id: string }>(`${K}/${encodeURIComponent(id)}/adopt`, { method: 'POST', body: {} });
  if (!r.ok) return { ok: false, message: r.message };
  refreshItem(id);
  redirect(`/knowledge/${r.data.id}`);
}

// ---------------------------------------------------------------- documents

async function fileBody(form: FormData): Promise<{ ok: true; body: Record<string, unknown> | null } | { ok: false; message: string }> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { ok: true, body: null };
  if (file.size > MAX_FILE) return { ok: false, message: 'File larger than 20 MB' };
  const name = file.name.toLowerCase();
  // Browsers often leave Markdown and CSV untyped; infer from the extension only for text types.
  const mimeType = file.type || (name.endsWith('.md') ? 'text/markdown' : name.endsWith('.csv') ? 'text/csv' : name.endsWith('.txt') ? 'text/plain' : 'application/octet-stream');
  return {
    ok: true,
    body: { fileName: file.name, mimeType, contentBase64: Buffer.from(await file.arrayBuffer()).toString('base64'), changeNote: opt(form, 'changeNote'), manualText: opt(form, 'manualText') },
  };
}

function metadata(form: FormData) {
  const date = (k: string) => (str(form, k) ? new Date(str(form, k)).toISOString() : undefined);
  return {
    publisher: opt(form, 'publisher'), documentNumber: opt(form, 'documentNumber'), edition: opt(form, 'edition'), section: opt(form, 'section'),
    url: opt(form, 'url'), description: opt(form, 'description'), publicationDate: date('publicationDate'), effectiveDate: date('effectiveDate'),
    equipmentTypes: list(form, 'equipmentTypes').map((x) => x.toUpperCase()),
    componentTypes: list(form, 'componentTypes').map((x) => x.toUpperCase()),
    parameterKeys: list(form, 'parameterKeys'),
  };
}

export async function createDocument(_: ActionState, form: FormData): Promise<ActionState> {
  const file = await fileBody(form);
  if (!file.ok) return file;
  const r = await api<{ id: string }>(D, {
    method: 'POST',
    body: { referenceKey: str(form, 'referenceKey'), kind: str(form, 'kind'), title: str(form, 'title'), metadata: metadata(form), ...(file.body ? { file: file.body } : {}) },
  });
  if (!r.ok) return { ok: false, message: r.message };
  refreshDocument();
  redirect(`/knowledge/documents/${r.data.id}`);
}

export async function updateDocument(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${D}/${encodeURIComponent(id)}`, 'PATCH', { kind: opt(form, 'kind'), title: opt(form, 'title'), ...metadata(form) }, 'Saved', () => refreshDocument(id));
}

export async function uploadVersion(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const file = await fileBody(form);
  if (!file.ok) return file;
  if (!file.body) return { ok: false, message: 'Choose a file' };
  const r = await api<{ versionNo: number; extractionStatus: string }>(`${D}/${encodeURIComponent(id)}/versions`, { method: 'POST', body: file.body });
  if (!r.ok) return { ok: false, message: r.message };
  refreshDocument(id);
  return { ok: true, message: `Version ${r.data.versionNo} uploaded (text: ${r.data.extractionStatus.replaceAll('_', ' ').toLowerCase()})` };
}

export async function withdrawVersion(id: string, versionId: string): Promise<ActionState> {
  return call(`${D}/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`, 'DELETE', undefined, 'File version withdrawn', () => refreshDocument(id));
}

export async function submitDocument(id: string): Promise<ActionState> {
  return call(`${D}/${encodeURIComponent(id)}/submit`, 'POST', {}, 'Submitted for review', () => refreshDocument(id));
}

export async function decideDocument(id: string, decision: 'APPROVED' | 'REJECTED', _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${D}/${encodeURIComponent(id)}/decision`, 'POST', { decision, comment: opt(form, 'comment') }, decision === 'APPROVED' ? 'Approved' : 'Rejected', () => refreshDocument(id));
}

export async function archiveDocument(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return call(`${D}/${encodeURIComponent(id)}/archive`, 'POST', { reason: str(form, 'reason') }, 'Archived', () => refreshDocument(id));
}

export interface AskPassage {
  id: string; source: 'ITEM' | 'DOCUMENT'; title: string; text: string; cited: boolean;
  itemId?: string; knowledgeKey?: string; version?: number; category?: string; scope?: string; approvedAt?: string | null;
  references?: { referenceId: string; referenceKey: string; title: string; locator: string | null }[];
  referenceId?: string; referenceKey?: string; versionId?: string; versionNo?: number; sha256?: string; fileName?: string; page?: number | null;
}
export interface AskAnswer {
  id: string; question: string; mode: 'EXTRACTIVE' | 'MODEL'; model: string | null; answered: boolean;
  statements: { text: string; citations: string[] }[]; passages: AskPassage[];
  fallbackReason: string | null; notice: string | null; caveat: string; askedAt: string;
}
export type AskState = { ok: true; answer: AskAnswer } | { ok: false; message: string } | null;

/** Asks the knowledge assistant. Only approved knowledge is used; every statement cites a passage. */
export async function askKnowledge(_: AskState, form: FormData): Promise<AskState> {
  const question = str(form, 'question');
  if (question.length < 3) return { ok: false, message: 'Write a question (at least 3 characters)' };
  const r = await api<AskAnswer>(`${K}/ask`, {
    method: 'POST',
    body: { question, equipmentType: opt(form, 'equipmentType'), componentType: opt(form, 'componentType'), parameterKey: opt(form, 'parameterKey') },
  });
  if (!r.ok) return { ok: false, message: r.message };
  return { ok: true, answer: r.data };
}
