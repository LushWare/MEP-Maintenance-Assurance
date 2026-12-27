import type { EquipmentTemplate, TemplateParameter, TemplateSensorSlot, TemplateSpecificationField } from '@tscrm/assurance-contracts';
import { configurationMatches } from './engineering-context';

/**
 * Instantiate an equipment template for one asset. Produces the component tree,
 * parameter definitions (all limits UNCONFIGURED), specification fields, sensor
 * slots, settings (all UNCONFIGURED) and maintenance/inspection categories that the
 * service layer writes to the assurance schema in one transaction.
 */

export interface InstantiationOverrides {
  /** Template component keys to leave out (e.g. the unit has no pre-filter). Their children and dependants are removed too. */
  excludeComponents?: string[];
  /** Relabel components, e.g. { supply_fan: 'Supply fan SF-1' }. */
  componentLabels?: Record<string, string>;
  /** Additional asset-specific parameters (must not collide with template keys). */
  additionalParameters?: TemplateParameter[];
}

export interface InstantiatedComponent { key: string; componentType: string; label: string; parentKey: string | null }
export interface InstantiatedParameter extends TemplateParameter { limitStatus: 'UNCONFIGURED' | 'NOT_REQUIRED'; origin: 'TEMPLATE' | 'OVERRIDE' }
export interface InstantiatedSetting { key: string; label: string; unit: string; purpose: string; status: 'UNCONFIGURED' }

export interface InstantiationResult {
  templateKey: string;
  templateVersion: string;
  configuration: Record<string, string>;
  components: InstantiatedComponent[];
  parameters: InstantiatedParameter[];
  specificationFields: TemplateSpecificationField[];
  sensorSlots: TemplateSensorSlot[];
  settings: InstantiatedSetting[];
  maintenanceCategories: string[];
  inspectionCategories: string[];
  /** Mandatory sensor slots: the service reports these as "unmapped" until a data point is mapped. */
  mandatorySlotKeys: string[];
}

export class TemplateInstantiationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Template instantiation failed: ${problems.join('; ')}`);
  }
}

export function instantiateTemplate(
  template: EquipmentTemplate,
  configurationInput: Record<string, string> = {},
  overrides: InstantiationOverrides = {},
): InstantiationResult {
  const problems: string[] = [];

  // configuration: defaults + validation
  const configuration: Record<string, string> = {};
  for (const opt of template.configurationOptions ?? []) {
    const v = configurationInput[opt.key] ?? opt.default;
    if (v === undefined) problems.push(`configuration ${opt.key} is required (one of ${opt.values.join(', ')})`);
    else if (!opt.values.includes(v)) problems.push(`configuration ${opt.key}=${v} is not one of ${opt.values.join(', ')}`);
    else configuration[opt.key] = v;
  }
  for (const k of Object.keys(configurationInput)) {
    if (!(template.configurationOptions ?? []).some((o) => o.key === k)) problems.push(`unknown configuration option ${k}`);
  }
  const allComponentKeys = new Set(template.components.map((c) => c.key));
  for (const k of overrides.excludeComponents ?? []) if (!allComponentKeys.has(k)) problems.push(`cannot exclude unknown component ${k}`);
  for (const k of Object.keys(overrides.componentLabels ?? {})) if (!allComponentKeys.has(k)) problems.push(`cannot relabel unknown component ${k}`);
  if (problems.length) throw new TemplateInstantiationError(problems);

  // components: apply configuration conditions and exclusions, cascading to children
  const excluded = new Set(overrides.excludeComponents ?? []);
  const kept = new Map<string, InstantiatedComponent>();
  let changed = true;
  const pending = template.components.filter((c) => configurationMatches(configuration, c.condition) && !excluded.has(c.key));
  // a component survives only if its parent survives (iterate to a fixed point; templates are shallow)
  while (changed) {
    changed = false;
    for (const c of pending) {
      if (kept.has(c.key)) continue;
      if (!c.parentKey || kept.has(c.parentKey)) {
        kept.set(c.key, { key: c.key, componentType: c.componentType, label: overrides.componentLabels?.[c.key] ?? c.label, parentKey: c.parentKey ?? null });
        changed = true;
      }
    }
  }
  const componentOk = (key?: string): boolean => !key || kept.has(key);

  const parameters: InstantiatedParameter[] = template.parameters
    .filter((p) => configurationMatches(configuration, p.condition) && componentOk(p.componentKey))
    .map((p) => ({ ...p, limitStatus: p.limitsPolicy === 'REQUIRES_APPROVAL' ? 'UNCONFIGURED' : 'NOT_REQUIRED', origin: 'TEMPLATE' }));
  const paramKeys = new Set(parameters.map((p) => p.key));
  // derived parameters need their operands
  const derivedDropped = parameters.filter((p) => p.derivation && !p.derivation.operands.every((o) => paramKeys.has(o)));
  for (const d of derivedDropped) paramKeys.delete(d.key);

  for (const extra of overrides.additionalParameters ?? []) {
    if (paramKeys.has(extra.key) || template.parameters.some((p) => p.key === extra.key)) {
      throw new TemplateInstantiationError([`additional parameter ${extra.key} collides with a template parameter`]);
    }
    if (extra.componentKey && !kept.has(extra.componentKey)) throw new TemplateInstantiationError([`additional parameter ${extra.key} references missing component ${extra.componentKey}`]);
    paramKeys.add(extra.key);
    parameters.push({ ...extra, limitStatus: extra.limitsPolicy === 'REQUIRES_APPROVAL' ? 'UNCONFIGURED' : 'NOT_REQUIRED', origin: 'OVERRIDE' });
  }
  const finalParameters = parameters.filter((p) => paramKeys.has(p.key));

  const sensorSlots = template.sensorSlots.filter((s) => configurationMatches(configuration, s.condition) && paramKeys.has(s.parameterKey));
  const specificationFields = template.specificationFields.filter((f) => configurationMatches(configuration, f.condition) && componentOk(f.componentKey));
  const settings: InstantiatedSetting[] = (template.settings ?? [])
    .filter((s) => configurationMatches(configuration, s.condition))
    .map((s) => ({ key: s.key, label: s.label, unit: s.unit, purpose: s.purpose, status: 'UNCONFIGURED' }));

  return {
    templateKey: template.templateKey,
    templateVersion: template.version,
    configuration,
    components: [...kept.values()],
    parameters: finalParameters,
    specificationFields,
    sensorSlots,
    settings,
    maintenanceCategories: [...template.maintenanceCategories],
    inspectionCategories: [...template.inspectionCategories],
    mandatorySlotKeys: sensorSlots.filter((s) => s.classification === 'MANDATORY').map((s) => s.key),
  };
}
