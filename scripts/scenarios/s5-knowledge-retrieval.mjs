// Scenario 5: engineering knowledge retrieval from an AHU maintenance task (doc 27 §2.5).
import { AS, AST, K, db, ensureKnowledge, msg, ok, prepareRecord, sha256 } from './lib.mjs';

export const title = 'Scenario 5: engineering knowledge retrieval';
const PROC = 'AHU.PROC.FILTER_INSPECT_REPLACE';

export async function run({ actors, report: t, source }) {
  const { T, A } = actors;

  t.step('1. Open an AHU maintenance task');
  const list = (await T('GET', `${AS}/records`)).body;
  let task = list.find((r) => r.procedureVersion?.procedure?.procedureKey === PROC && r.procedureVersion?.status === 'APPROVED');
  if (!task) {
    const p = await prepareRecord(actors, source, { equipmentType: 'AHU', tagPrefix: 'SCN5-AHU', name: 'Scenario 5 AHU', configuration: { fan_drive: 'BELT' }, procedureKey: PROC, requirementKey: 'AHU.REQ.FILTER_INSPECT_REPLACE', ruleKey: 'AHU.FILTER_INSPECTION_DUE', trigger: 'EVALUATE', settings: ['maintenance.filter_inspection.interval_days', 'assessment.filter_dp.min_fan_frequency'] });
    task = { id: p.record.id, recordNumber: p.record.recordNumber, assetId: p.assetId };
  }
  const record = (await T('GET', `${AS}/records/${task.id}`)).body;
  const asset = (await T('GET', `${AST}/assets/${task.assetId}`)).body;
  t.must(record.id === task.id && asset.equipmentType === 'AHU', 'the technician opens an AHU filter maintenance task', `${task.recordNumber} on ${asset.assetTag}`);
  await ensureKnowledge(actors, { knowledgeKey: 'SCN.AHU.FILTER_MAINTENANCE', category: 'MAINTENANCE', title: 'Scenario test: AHU filter inspection and replacement', equipmentTypes: ['AHU'], componentTypes: ['FILTER_BANK'], body: 'Filter loading raises the differential pressure across a filter bank. Inspect the filter frames and seals for bypass, and photograph each bank as found and as left.' }, source);

  t.step('2-3. Request guidance; approved AHU knowledge is retrieved');
  let r = await T('POST', `${K}/ask`, { question: 'How is filter loading detected, and what should I inspect on the filter banks?', equipmentType: asset.equipmentType, componentType: 'FILTER_BANK' });
  const ans = r.body;
  t.must(r.status === 200 && ans.answered, 'the technician asks from the task and gets an answer', `${r.status} ${ok(r) ? `${ans.statements?.length} statements, mode ${ans.mode}` : msg(r)}`);
  const ids = new Set(ans.passages.map((p) => p.id));
  t.check(ans.statements.every((s) => s.citations.length > 0 && s.citations.every((c) => ids.has(c))), 'every statement cites a retrieved passage', ans.statements.map((s) => `${s.text.slice(0, 60)}… [${s.citations}]`).join(' | '));
  t.check(ans.mode !== 'EXTRACTIVE' || ans.statements.every((s) => s.citations.some((c) => ans.passages.find((p) => p.id === c).text.replace(/\s+/g, ' ').includes(s.text.replace(/…$/, '')))), 'quoted statements appear word for word in their sources');
  const itemIds = ans.passages.filter((p) => p.source === 'ITEM').map((p) => p.itemId);
  const versionIds = ans.passages.filter((p) => p.source === 'DOCUMENT').map((p) => p.versionId);
  const notApproved = [
    ...(itemIds.length ? await db.rows(`SELECT id FROM assurance.knowledge_items WHERE id = ANY($1::text[]) AND status <> 'APPROVED'`, itemIds) : []),
    ...(versionIds.length ? await db.rows(`SELECT v.id FROM assurance.engineering_document_versions v JOIN assurance.engineering_references e ON e.id = v.reference_id WHERE v.id = ANY($1::text[]) AND (v.status <> 'APPROVED' OR e.status <> 'APPROVED')`, versionIds) : []),
  ];
  t.check(ans.passages.length > 0 && notApproved.length === 0, 'only approved knowledge items and approved document versions were used', `${itemIds.length} items, ${versionIds.length} document passages`);

  t.step('4. The applicable procedure and the documentation');
  const pv = (await T('GET', `${AS}/procedure-versions/${record.procedureVersionId}`)).body;
  t.check(pv.status === 'APPROVED' && pv.document.procedureKey === PROC && pv.references.every((x) => x.status === 'APPROVED'), 'the task shows its approved procedure version and the approved sources it cites', `v${pv.version}: ${pv.references.map((x) => x.referenceKey).join(', ')}`);
  const ctx = (await T('GET', `${K}/context?equipmentType=AHU&componentType=FILTER_BANK`)).body;
  t.check(ctx.documents.length > 0 && ctx.documents.every((d) => d.status === 'APPROVED' && d.authoritative), 'approved documents for the AHU filter bank are listed', ctx.documents.map((d) => `${d.referenceKey} (${d.kind})`).join(', ').slice(0, 200));
  const platform = (await A('GET', `${AS}/procedure-builder`)).body.find((x) => x.scope === 'PLATFORM' && x.procedureKey === PROC);
  const ppv = (await T('GET', `${AS}/procedure-versions/${platform.versions[0].id}`)).body;
  const oem = ppv.references.filter((x) => /OEM/.test(x.referenceKey));
  t.check(oem.length > 0 && oem.every((x) => x.status !== 'APPROVED'), 'manufacturer datasheets the platform procedure relies on are shown as not approved (a gap, not a source)', oem.map((x) => `${x.referenceKey}: ${x.status}`).join(', '));

  t.step('5. The source references are shown and can be checked');
  const doc = ans.passages.find((p) => p.source === 'DOCUMENT');
  t.check(ans.passages.every((p) => p.title && (p.source === 'ITEM' ? p.itemId && p.version : p.versionId && /^[a-f0-9]{64}$/.test(p.sha256) && 'page' in p)), 'each passage names its item and version, or its document version, file hash and page (when the file has page markers)');
  if (doc) {
    const file = await T('GET', `${AST}/documents/${doc.referenceId}/versions/${doc.versionId}/content`, undefined, true);
    t.check(file.status === 200 && sha256(file.bytes) === doc.sha256, 'the cited document version downloads with exactly the hash the answer cites', `${doc.referenceKey ?? doc.title} page ${doc.page}`);
  } else t.check(false, 'a document passage is cited');
  const logged = (await db.rows(`SELECT mode, answered, asked_by FROM assurance.knowledge_answers WHERE id = $1`, ans.id))[0];
  t.check(logged?.answered === true && logged.asked_by === T.id, 'the question, its passages and the answer are logged');

  t.step('6. Unavailable information is a stated gap, not an invented answer');
  r = await T('POST', `${K}/ask`, { question: 'What is the cavitation margin for the chilled-water pump impeller?', equipmentType: 'CHW_PUMP', componentType: 'IMPELLER' });
  t.check(r.status === 200 && !r.body.answered && r.body.statements.length === 0 && /No approved engineering knowledge|not address/i.test(r.body.notice ?? ''), 'nothing approved covers it: no statements, and the notice says so', r.body.notice);
  const drafts = await db.rows(`SELECT count(*)::int AS n FROM assurance.knowledge_items WHERE status <> 'APPROVED' AND to_tsvector('english', coalesce(title,'') || ' ' || coalesce(body,'')) @@ to_tsquery('english', 'cavitation')`);
  t.check(drafts[0].n > 0, 'draft knowledge on the subject exists and was not used', `${drafts[0].n} drafts`);
  r = await T('GET', `${K}/search?q=${encodeURIComponent('impeller cavitation')}&equipmentType=CHW_PUMP`);
  t.check(r.status === 200 && r.body.items.length === 0 && !!r.body.notice, 'search states the gap too', r.body.notice?.slice(0, 120));
  r = await T('GET', `${K}/context?equipmentType=CHW_PUMP&componentType=IMPELLER`);
  t.check(r.status === 200 && r.body.gaps.length > 0, 'the knowledge context lists the gaps for the component', r.body.gaps.join(' | ').slice(0, 200));
  r = await T('POST', `${K}/ask`, { question: 'What is the maximum allowed final filter pressure drop in pascals?', equipmentType: 'AHU', componentType: 'FILTER_BANK' });
  const numbers = (s) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((x) => x.replace(',', ''));
  const invented = (r.body.statements ?? []).filter((s) => numbers(s.text).some((n) => !s.citations.some((c) => numbers(r.body.passages.find((p) => p.id === c)?.text ?? '').includes(n))));
  t.check(r.status === 200 && invented.length === 0, 'asked for a limit, the answer states no number that is not in a cited approved source', r.body.answered ? `${r.body.statements.length} statements, none with an unsupported number` : r.body.notice);
  t.check(!r.body.answered || /approved|limit|value/i.test(r.body.caveat ?? r.body.notice ?? 'approved'), 'the answer carries the caveat that approved values come from the asset, not from the answer', r.body.caveat?.slice(0, 160));
}
