import type { AnswerCondition, ProcedureStep } from '@tscrm/assurance-contracts';

/**
 * Answer-based logic of a digital inspection form: which steps apply given the answers so far,
 * and what a valid answer to each field type is. Pure and deterministic, so the inspection
 * service, the verification engine and the procedure preview all reach the same result.
 *
 * The rendered form (configuration conditions already applied) is fixed when the inspection
 * starts. `showWhen` conditions are evaluated against the current answers every time.
 */

export interface FormSection { key: string; showWhen?: AnswerCondition; steps: ProcedureStep[] }

export type Activity =
  | { active: true }
  /** undetermined: the answer that decides it has not been given yet. */
  | { active: false; undetermined: boolean; reason: string };

export interface FormActivity {
  sections: Record<string, Activity>;
  steps: Record<string, Activity>;
}

type Answers = Record<string, { value?: unknown } | undefined>;

/** The answer as a list of option values (a MULTI_SELECT answer is a list; no answer is empty). */
export function answerValues(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) return value.map((v) => String(v));
  return [String(value)];
}

/** True when the answer contains at least one of the values. */
export function answerIn(value: unknown, values: string[]): boolean {
  return answerValues(value).some((v) => values.includes(v));
}

const ACTIVE: Activity = { active: true };

/**
 * Applies the `showWhen` conditions in document order. A condition may only refer to an
 * earlier step (the procedure builder refuses anything else); a step whose controlling step
 * does not apply does not apply either.
 */
export function formActivity(sections: FormSection[], answers: Answers): FormActivity {
  const out: FormActivity = { sections: {}, steps: {} };
  const titles = new Map<string, string>();
  const check = (c: AnswerCondition | undefined): Activity => {
    if (!c) return ACTIVE;
    const controller = out.steps[c.stepKey];
    const name = titles.get(c.stepKey) ?? c.stepKey;
    if (!controller) return { active: false, undetermined: false, reason: `Depends on step ${c.stepKey}, which is not earlier in this form` };
    if (!controller.active) return { active: false, undetermined: controller.undetermined, reason: `Depends on "${name}", which does not apply` };
    const given = answerValues(answers[c.stepKey]?.value);
    if (given.length === 0) return { active: false, undetermined: true, reason: `Applies when "${name}" is answered ${c.in.join(' or ')}` };
    if (given.some((v) => c.in.includes(v))) return ACTIVE;
    return { active: false, undetermined: false, reason: `"${name}" was answered ${given.join(', ')}; applies only for ${c.in.join(' or ')}` };
  };
  for (const section of sections) {
    const sa = check(section.showWhen);
    out.sections[section.key] = sa;
    for (const step of section.steps) {
      out.steps[step.key] = sa.active ? check(step.showWhen) : sa;
      titles.set(step.key, step.title);
    }
  }
  return out;
}

/** The steps of the form that apply given the answers. */
export function activeSteps(sections: FormSection[], answers: Answers): ProcedureStep[] {
  const a = formActivity(sections, answers);
  return sections.flatMap((s) => s.steps).filter((s) => a.steps[s.key]?.active);
}

// ---------------------------------------------------------------- answers

export type AnswerCheck = { ok: true; value: string | string[] | null } | { ok: false; message: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function realDate(text: string): boolean {
  const [y, m, d] = text.slice(0, 10).split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Normalises and checks the answer to a step with a value: SELECTION and SCAN (one string),
 * MULTI_SELECT (a list of option values), DATE (ISO date, or date-time with an offset) and TEXT.
 * `completed` answers must be complete: an option chosen, enough options, a date, a code.
 * Other step types carry no value (null).
 */
export function checkAnswer(step: ProcedureStep, input: { value?: string | null; values?: string[] | null; completed: boolean }): AnswerCheck {
  const text = input.value?.trim() ? input.value.trim() : null;
  const options = new Set((step.options ?? []).map((o) => o.value));
  switch (step.stepType) {
    case 'SELECTION':
      if (input.completed && !text) return { ok: false, message: 'Choose one of the options' };
      if (text && !options.has(text)) return { ok: false, message: `"${text}" is not an option of step ${step.key}` };
      return { ok: true, value: text };
    case 'MULTI_SELECT': {
      const values = [...new Set((input.values ?? []).map((v) => v.trim()).filter(Boolean))];
      const bad = values.filter((v) => !options.has(v));
      if (bad.length) return { ok: false, message: `Not options of step ${step.key}: ${bad.join(', ')}` };
      const min = step.minSelections ?? 1;
      if (input.completed && values.length < min) return { ok: false, message: `Choose at least ${min} option${min === 1 ? '' : 's'}` };
      // Keep the procedure's option order, so equal answers have equal digests.
      return { ok: true, value: values.length ? (step.options ?? []).map((o) => o.value).filter((v) => values.includes(v)) : null };
    }
    case 'DATE': {
      if (input.completed && !text) return { ok: false, message: step.dateMode === 'DATETIME' ? 'Enter the date and time' : 'Enter the date' };
      if (!text) return { ok: true, value: null };
      if (step.dateMode === 'DATETIME') {
        if (!DATETIME.test(text) || !realDate(text) || Number.isNaN(Date.parse(text))) return { ok: false, message: 'Enter a date and time with its UTC offset, e.g. 2026-05-01T14:30+04:00' };
        return { ok: true, value: new Date(text).toISOString() };
      }
      if (!DATE.test(text) || !realDate(text)) return { ok: false, message: 'Enter a date as YYYY-MM-DD' };
      return { ok: true, value: text };
    }
    case 'SCAN':
      if (input.completed && !text) return { ok: false, message: 'Scan or enter the code' };
      if (text && text.length > 512) return { ok: false, message: 'The scanned code is longer than 512 characters' };
      return { ok: true, value: text };
    case 'TEXT':
      return { ok: true, value: text };
    default:
      return { ok: true, value: null };
  }
}

/**
 * Does a scanned code identify this asset? Accepted: the asset tag (case and surrounding space
 * ignored), the asset id, or a link whose last path segment or `asset` query value is one of them.
 */
export function scanIdentifiesAsset(code: string, asset: { assetId: string; assetTag?: string | null }): boolean {
  const ids = [asset.assetId, asset.assetTag].filter((x): x is string => !!x).map((x) => x.trim().toLowerCase());
  const candidates = [code.trim()];
  try {
    const url = new URL(code.trim());
    const last = url.pathname.split('/').filter(Boolean).pop();
    if (last) candidates.push(decodeURIComponent(last));
    const q = url.searchParams.get('asset') ?? url.searchParams.get('assetTag');
    if (q) candidates.push(q);
  } catch {
    // not a link
  }
  return candidates.some((c) => ids.includes(c.trim().toLowerCase()));
}
