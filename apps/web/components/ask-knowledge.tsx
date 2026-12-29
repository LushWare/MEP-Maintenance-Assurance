'use client';
import { FileText, MessageSquareQuote, Quote, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useActionState } from 'react';
import { askKnowledge, type AskPassage, type AskState } from '@/app/(app)/knowledge/actions';
import { buttonCls, inputCls } from './styles';

/** The knowledge assistant: a question in, an answer of cited statements out. */
export function AskKnowledge({ equipmentTypes }: { equipmentTypes: { key: string; label: string }[] }) {
  const [state, run, pending] = useActionState<AskState, FormData>(askKnowledge, null);
  const answer = state?.ok ? state.answer : null;
  return (
    <div className="space-y-6">
      <form action={run} className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <label className="block text-sm font-medium" htmlFor="question">Question</label>
        <textarea id="question" name="question" required minLength={3} maxLength={500} rows={2} className={inputCls} placeholder="How is filter loading detected on an AHU?" />
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">Equipment type</span>
            <select name="equipmentType" className={inputCls} defaultValue="">
              <option value="">Any</option>
              {equipmentTypes.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="mb-1 block text-xs text-muted">Component type</span><input name="componentType" className={inputCls} placeholder="FILTER_BANK" /></label>
          <label className="text-sm"><span className="mb-1 block text-xs text-muted">Parameter key</span><input name="parameterKey" className={inputCls} placeholder="ahu.final_filter.dp" /></label>
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending} className={buttonCls}><MessageSquareQuote aria-hidden className="h-4 w-4" /> {pending ? 'Looking in approved knowledge…' : 'Ask'}</button>
          {state && !state.ok && <span role="status" className="text-sm text-bad">{state.message}</span>}
        </div>
      </form>

      {answer && (
        <section aria-live="polite" className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide text-ok"><ShieldCheck aria-hidden className="h-3.5 w-3.5" /> From approved knowledge only</span>
              <span>·</span>
              <span>{answer.mode === 'MODEL' ? `Written by ${answer.model}, checked against the cited passages` : 'Quoted from the passages, no words added'}</span>
            </div>
            <p className="mb-3 font-medium">{answer.question}</p>
            {answer.notice && <p role="note" className="mb-3 rounded-lg bg-warn/10 p-3 text-sm text-warn">{answer.notice}</p>}
            {answer.statements.length > 0 && (
              <ul className="space-y-2">
                {answer.statements.map((s, i) => (
                  <li key={i} className="flex gap-2 text-sm">
                    {answer.mode === 'EXTRACTIVE' && <Quote aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-subtle" />}
                    <span>
                      {s.text}{' '}
                      {s.citations.map((c) => (
                        <a key={c} href={`#passage-${c}`} className="ml-0.5 rounded bg-brand/10 px-1 font-mono text-[11px] text-brand hover:underline">{c}</a>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {answer.fallbackReason && <p className="mt-3 text-xs text-muted">The model answer was not used: {answer.fallbackReason}</p>}
            <p className="mt-3 text-xs text-muted">{answer.caveat}</p>
            <p className="mt-1 font-mono text-[10px] text-subtle">answer {answer.id} · logged {new Date(answer.askedAt).toLocaleString()}</p>
          </div>

          {answer.passages.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-semibold">{answer.answered ? 'Sources' : 'Related approved passages'}</h2>
              <ol className="space-y-3">
                {answer.passages.map((p) => <PassageCard key={p.id} p={p} />)}
              </ol>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function PassageCard({ p }: { p: AskPassage }) {
  return (
    <li id={`passage-${p.id}`} className={`scroll-mt-24 rounded-xl border p-3 text-sm ${p.cited ? 'border-brand/40 bg-brand/5' : 'border-line bg-surface'}`}>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="rounded bg-inset px-1.5 font-mono text-xs">{p.id}</span>
        {p.source === 'ITEM' ? (
          <Link href={`/knowledge/${p.itemId}`} className="font-medium hover:underline">{p.title}</Link>
        ) : (
          <Link href={`/knowledge/documents/${p.referenceId}`} className="inline-flex items-center gap-1 font-medium hover:underline"><FileText aria-hidden className="h-3.5 w-3.5" /> {p.title}</Link>
        )}
        <span className="text-xs text-muted">
          {p.source === 'ITEM'
            ? `${p.knowledgeKey} v${p.version} · ${p.category?.toLowerCase()} · ${p.scope?.toLowerCase()}`
            : `${p.referenceKey} · file v${p.versionNo}${p.page ? ` · page ${p.page}` : ''}`}
        </span>
        {!p.cited && <span className="text-xs text-subtle">(not cited)</span>}
      </div>
      <p className="whitespace-pre-line text-soft">{p.text}</p>
      {p.source === 'ITEM' && p.references && p.references.length > 0 && (
        <p className="mt-1 text-xs text-muted">Rests on: {p.references.map((r) => `${r.referenceKey}${r.locator ? ` (${r.locator})` : ''}`).join('; ')}</p>
      )}
      {p.source === 'DOCUMENT' && p.sha256 && (
        <p className="mt-1 font-mono text-[10px] text-subtle">
          <a className="hover:underline" href={`/documents/${p.referenceId}/${p.versionId}`}>{p.fileName}</a> · sha256 {p.sha256}
        </p>
      )}
    </li>
  );
}
