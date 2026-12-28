import { BadRequestException, Injectable } from '@nestjs/common';
import type { EquipmentTemplate } from '@tscrm/assurance-contracts';
import { PrismaService } from '@tscrm/service-kit';

export interface Vocabulary {
  equipmentTypes: Set<string>;
  /** Component types per equipment type (from every template of the type). */
  components: Map<string, Set<string>>;
  parameters: Map<string, Set<string>>;
  /** Display names: component type -> name, parameter key -> label. */
  labels: Map<string, string>;
}

/**
 * The engineering vocabulary knowledge may refer to: equipment types, component types and
 * parameter keys, taken from the equipment templates in the catalogue (platform and tenant).
 * Knowledge cannot invent a component or a parameter that no template defines.
 */
@Injectable()
export class VocabularyService {
  constructor(private readonly prisma: PrismaService) {}

  async load(companyId: string): Promise<Vocabulary> {
    const versions = await this.prisma.equipmentTemplateVersion.findMany({
      where: { template: { OR: [{ companyId: null }, { companyId }] }, status: { notIn: ['RETIRED', 'REJECTED'] } },
      select: { document: true },
    });
    const v: Vocabulary = { equipmentTypes: new Set(), components: new Map(), parameters: new Map(), labels: new Map() };
    for (const { document } of versions) {
      const t = document as unknown as EquipmentTemplate;
      v.equipmentTypes.add(t.equipmentType);
      const comps = v.components.get(t.equipmentType) ?? new Set<string>();
      const params = v.parameters.get(t.equipmentType) ?? new Set<string>();
      for (const c of t.components ?? []) {
        comps.add(c.componentType);
        if (!v.labels.has(c.componentType)) v.labels.set(c.componentType, c.label);
      }
      for (const p of t.parameters ?? []) {
        params.add(p.key);
        if (!v.labels.has(p.key)) v.labels.set(p.key, p.name);
      }
      v.components.set(t.equipmentType, comps);
      v.parameters.set(t.equipmentType, params);
    }
    return v;
  }

  /** Throws 400 listing every unknown equipment type, component type or parameter key. */
  check(v: Vocabulary, equipmentTypes: string[], componentTypes: string[] = [], parameterKeys: string[] = []): void {
    const problems: string[] = [];
    for (const e of equipmentTypes) if (!v.equipmentTypes.has(e)) problems.push(`unknown equipment type ${e}`);
    const comps = new Set(equipmentTypes.flatMap((e) => [...(v.components.get(e) ?? [])]));
    const params = new Set(equipmentTypes.flatMap((e) => [...(v.parameters.get(e) ?? [])]));
    for (const c of componentTypes) if (!comps.has(c)) problems.push(`component type ${c} is not in any ${equipmentTypes.join('/')} template`);
    for (const k of parameterKeys) if (!params.has(k)) problems.push(`parameter ${k} is not in any ${equipmentTypes.join('/')} template`);
    if (problems.length) throw new BadRequestException(problems.join('; '));
  }
}
