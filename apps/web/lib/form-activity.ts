import type { Activity, AnswerCondition, FormActivity, Section } from './inspection-types';

/**
 * Client copy of formActivity in @tscrm/assurance-core (form-logic.ts), so the inspection form
 * can show and hide answer-dependent steps while offline. The assurance service applies the
 * same rules when it records an answer and when it verifies; it is the authority, and the
 * page shows the service's result whenever it is online. Keep the two in step.
 */
export function answerValues(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) return value.map((v) => String(v));
  return [String(value)];
}

const ACTIVE: Activity = { active: true };

export function formActivity(sections: Section[], answers: Record<string, { value?: unknown } | undefined>): FormActivity {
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
