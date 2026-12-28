/**
 * Platform engineering knowledge (content/knowledge): schema validity, referential integrity
 * against the templates, rules, requirements and procedures, and the guard-rails: nothing is
 * APPROVED, everything is illustrative, and no knowledge text carries a number (limits,
 * intervals, quantities and tolerances are approved per asset, never written into knowledge).
 */
import * as fs from 'fs';
import * as path from 'path';
import { validate, type EngineeringRule, type EquipmentTemplate, type KnowledgeItemDoc, type KnowledgeNodeRef, type MaintenanceProcedure, type MaintenanceRequirement } from '../src';

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const read = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8')) as T;
const list = (dir: string): string[] => fs.readdirSync(path.join(CONTENT, dir)).filter((f) => f.endsWith('.json')).map((f) => `${dir}/${f}`);

const items = list('knowledge').flatMap((f) => read<KnowledgeItemDoc[]>(f).map((doc) => ({ file: f, doc })));
const templates = list('equipment-templates').map((f) => read<EquipmentTemplate>(f));
const rules = new Set(list('engineering-rules').flatMap((f) => read<EngineeringRule[]>(f).map((r) => r.ruleKey)));
const requirements = new Map(list('maintenance-requirements').flatMap((f) => read<MaintenanceRequirement[]>(f)).map((r) => [r.requirementKey, r]));
const procedures = new Map(list('maintenance-procedures').map((f) => read<MaintenanceProcedure>(f)).map((p) => [p.procedureKey, p]));
const knowledgeKeys = new Map(items.map((i) => [i.doc.knowledgeKey, i.doc]));

const typesOf = (equipmentTypes: string[]) => templates.filter((t) => equipmentTypes.includes(t.equipmentType));
const componentTypesOf = (equipmentTypes: string[]) => new Set(typesOf(equipmentTypes).flatMap((t) => t.components.map((c) => c.componentType)));
const parametersOf = (equipmentTypes: string[]) => new Set(typesOf(equipmentTypes).flatMap((t) => t.parameters.map((p) => p.key)));

/** Why a node reference is dangling, or null when it resolves. */
function unresolved(node: KnowledgeNodeRef, equipmentTypes: string[]): string | null {
  switch (node.type) {
    case 'EQUIPMENT_TYPE': return templates.some((t) => t.equipmentType === node.key) ? null : 'no template for this equipment type';
    case 'COMPONENT': return componentTypesOf(equipmentTypes).has(node.key) ? null : 'component type not in the template';
    case 'PARAMETER': return parametersOf(equipmentTypes).has(node.key) ? null : 'parameter not in the template';
    case 'RULE': return rules.has(node.key) ? null : 'unknown rule';
    case 'REQUIREMENT': return requirements.has(node.key) ? null : 'unknown requirement';
    case 'PROCEDURE': return procedures.has(node.key) ? null : 'unknown procedure';
    case 'ACCEPTANCE_CRITERION': {
      const [proc, crit] = node.key.split('#');
      const p = procedures.get(proc ?? '');
      return p && (p.acceptanceCriteria ?? []).some((c) => c.criterionKey === crit) ? null : 'unknown procedure#criterion';
    }
    case 'FAILURE_MODE': return knowledgeKeys.get(node.key)?.category === 'FAILURE' ? null : 'no FAILURE knowledge item with this key';
    case 'KNOWLEDGE_ITEM': return knowledgeKeys.has(node.key) ? null : 'unknown knowledge item';
    case 'CAUSE':
    case 'SYMPTOM':
    case 'DETECTION_METHOD': return /^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)+$/.test(node.key) && node.label ? null : 'needs an upper dotted key and a label';
    default: return 'unknown node type';
  }
}

describe('platform knowledge content', () => {
  it('has items for both MVP equipment types and every category', () => {
    expect(new Set(items.flatMap((i) => i.doc.equipmentTypes))).toEqual(new Set(['AHU', 'CHW_PUMP']));
    expect(new Set(items.map((i) => i.doc.category))).toEqual(new Set(['EQUIPMENT', 'COMPONENT', 'PARAMETER', 'FAILURE', 'MAINTENANCE', 'OPERATIONAL']));
  });

  it.each(items.map((i) => [i.doc.knowledgeKey, i.doc]))('%s validates against the schema', (_k, doc) => {
    expect(validate('knowledgeItem', doc).errors).toEqual([]);
  });

  it('keys are unique', () => {
    expect(knowledgeKeys.size).toBe(items.length);
  });

  it('nothing is APPROVED and everything is illustrative', () => {
    for (const { doc } of items) {
      expect({ key: doc.knowledgeKey, status: doc.status, illustrative: doc.illustrative }).toEqual({ key: doc.knowledgeKey, status: 'DRAFT', illustrative: true });
    }
  });

  it('every item says which sources an engineer must cite', () => {
    for (const { doc } of items) expect({ key: doc.knowledgeKey, n: (doc.sourcesNeeded ?? []).length > 0 }).toEqual({ key: doc.knowledgeKey, n: true });
  });

  it('no knowledge text contains a number (no invented limits, intervals or quantities)', () => {
    for (const { doc } of items) {
      for (const [field, text] of [['title', doc.title], ['summary', doc.summary], ['body', doc.body ?? '']] as const) {
        expect({ key: doc.knowledgeKey, field, digits: text.match(/\d+/g) ?? [] }).toEqual({ key: doc.knowledgeKey, field, digits: [] });
      }
    }
  });

  it('component types and parameter keys exist in the templates of the item equipment types', () => {
    for (const { doc } of items) {
      const comps = componentTypesOf(doc.equipmentTypes);
      const params = parametersOf(doc.equipmentTypes);
      for (const c of doc.componentTypes ?? []) expect({ key: doc.knowledgeKey, component: c, exists: comps.has(c) }).toEqual({ key: doc.knowledgeKey, component: c, exists: true });
      for (const p of doc.parameterKeys ?? []) expect({ key: doc.knowledgeKey, parameter: p, exists: params.has(p) }).toEqual({ key: doc.knowledgeKey, parameter: p, exists: true });
    }
  });

  it('every link resolves to something that exists', () => {
    for (const { doc } of items) {
      for (const l of doc.links ?? []) {
        for (const node of [l.from, l.to]) {
          expect({ key: doc.knowledgeKey, node: `${node.type}:${node.key}`, problem: unresolved(node, doc.equipmentTypes) }).toEqual({ key: doc.knowledgeKey, node: `${node.type}:${node.key}`, problem: null });
        }
      }
    }
  });

  it('REQUIREMENT -PERFORMED_BY-> PROCEDURE links agree with the requirement documents', () => {
    for (const { doc } of items) {
      for (const l of (doc.links ?? []).filter((x) => x.relation === 'PERFORMED_BY')) {
        expect(l.from.type).toBe('REQUIREMENT');
        expect({ requirement: l.from.key, procedure: requirements.get(l.from.key)?.procedureKey }).toEqual({ requirement: l.from.key, procedure: l.to.key });
      }
    }
  });

  it('a link is not repeated within an item and never points at itself', () => {
    for (const { doc } of items) {
      const seen = new Set<string>();
      for (const l of doc.links ?? []) {
        const id = `${l.from.type}:${l.from.key}-${l.relation}->${l.to.type}:${l.to.key}`;
        expect({ key: doc.knowledgeKey, id, dup: seen.has(id), self: l.from.type === l.to.type && l.from.key === l.to.key }).toEqual({ key: doc.knowledgeKey, id, dup: false, self: false });
        seen.add(id);
      }
    }
  });
});
