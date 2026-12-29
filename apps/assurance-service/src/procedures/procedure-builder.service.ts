import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { validate, type EquipmentTemplate, type MaintenanceProcedure } from '@tscrm/assurance-contracts';
import {
  checkProcedure,
  checkProcedureReadiness,
  compareProcedures,
  nextProcedureVersion,
  procedureOutput,
  procedureSkeleton,
  renderInspectionForm,
  toFsmChecklist,
  type EngineeringContext,
  type ProcedureIssue,
} from '@tscrm/assurance-core';
import { documentSha256, Prisma, PrismaService, ServiceClient, type Principal } from '@tscrm/service-kit';

type Version = Prisma.MaintenanceProcedureVersionGetPayload<{ include: { procedure: true } }>;
type Tx = Prisma.TransactionClient;
export interface ReferenceStatus { referenceKey: string; id: string | null; title: string | null; status: string }

const OPEN = ['DRAFT', 'IN_REVIEW', 'REJECTED'] as const;
const MAX_DOCUMENT_BYTES = 512 * 1024;
const KEY = /^[A-Z][A-Z0-9_]*(\.[A-Z0-9_]+)*$/;

/**
 * Procedure builder (doc 24). Tenant procedures are versioned copies of the procedure schema:
 * an HVAC engineer drafts, checks, previews and submits a version; a different engineer, who
 * did not edit it, approves it, which publishes it (the previous published version becomes
 * SUPERSEDED). Platform procedures are illustrative content: they are adopted, never edited.
 */
@Injectable()
export class ProcedureBuilderService {
  constructor(private readonly prisma: PrismaService, private readonly client: ServiceClient) {}

  // ---------------------------------------------------------------- reads

  async list(p: Principal) {
    const rows = await this.prisma.maintenanceProcedure.findMany({
      where: { OR: [{ companyId: null }, { companyId: p.companyId }] },
      include: { versions: { orderBy: { createdAt: 'desc' }, select: { id: true, version: true, status: true, createdAt: true, approvedAt: true, submittedAt: true } } },
      orderBy: [{ procedureKey: 'asc' }, { companyId: { sort: 'asc', nulls: 'last' } }],
    });
    const adopted = new Set(rows.filter((r) => r.companyId).map((r) => r.procedureKey));
    return rows.map((r) => ({
      id: r.id,
      procedureKey: r.procedureKey,
      title: r.title,
      equipmentTypes: r.equipmentTypeKeys,
      scope: r.companyId ? 'TENANT' : 'PLATFORM',
      adopted: r.companyId ? true : adopted.has(r.procedureKey),
      published: r.versions.find((v) => v.status === 'APPROVED') ?? null,
      open: r.companyId ? r.versions.find((v) => (OPEN as readonly string[]).includes(v.status)) ?? null : null,
      versions: r.versions,
    }));
  }

  async get(p: Principal, id: string) {
    const v = await this.version(p, id);
    const tenant = v.procedure.companyId !== null;
    const [siblings, approvals, usage] = await Promise.all([
      this.prisma.maintenanceProcedureVersion.findMany({
        where: { procedureId: v.procedureId },
        select: { id: true, version: true, status: true, createdAt: true, createdBy: true, submittedAt: true, approvedAt: true, approvedBy: true, changeNote: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.approval.findMany({ where: { companyId: p.companyId, subjectType: 'PROCEDURE_VERSION', subjectId: v.id }, orderBy: { decidedAt: 'desc' } }),
      Promise.all([this.prisma.inspectionInstance.count({ where: { procedureVersionId: v.id } }), this.prisma.assuranceRecord.count({ where: { procedureVersionId: v.id } })]),
    ]);
    const base = v.basedOnVersionId
      ? await this.prisma.maintenanceProcedureVersion.findUnique({ where: { id: v.basedOnVersionId }, select: { id: true, version: true, status: true, procedure: { select: { companyId: true } } } })
      : null;
    const doc = v.document as unknown as MaintenanceProcedure;
    const { issues, references } = await this.assess(p.companyId, doc);
    const errors = issues.filter((i) => i.level === 'ERROR');
    const editable = tenant && (v.status === 'DRAFT' || v.status === 'REJECTED');
    const submitProblems = editable ? this.submitProblems(doc, errors) : [];
    const approveProblems = v.status === 'IN_REVIEW' ? this.approveProblems(errors, references) : [];
    const open = siblings.find((s) => (OPEN as readonly string[]).includes(s.status));
    return {
      id: v.id,
      version: v.version,
      status: v.status,
      scope: tenant ? 'TENANT' : 'PLATFORM',
      document: doc,
      documentSha256: v.documentSha256,
      changeNote: v.changeNote,
      basedOn: base ? { id: base.id, version: base.version, status: base.status, scope: base.procedure.companyId ? 'TENANT' : 'PLATFORM' } : null,
      createdBy: v.createdBy, createdAt: v.createdAt, updatedBy: v.updatedBy, updatedAt: v.updatedAt,
      submittedBy: v.submittedBy, submittedAt: v.submittedAt, approvedBy: v.approvedBy, approvedAt: v.approvedAt,
      contributors: v.contributors,
      procedure: { id: v.procedure.id, procedureKey: v.procedure.procedureKey, title: v.procedure.title, equipmentTypes: v.procedure.equipmentTypeKeys },
      versions: siblings,
      approvals,
      usage: { inspections: usage[0], records: usage[1] },
      issues,
      references,
      workflow: {
        editable,
        submitProblems,
        approveProblems,
        canWithdraw: tenant && v.status === 'IN_REVIEW',
        canDelete: editable && usage[0] === 0 && usage[1] === 0,
        canAdopt: !tenant && !(await this.prisma.maintenanceProcedure.findFirst({ where: { companyId: p.companyId, procedureKey: v.procedure.procedureKey }, select: { id: true } })),
        canCreateVersion: tenant && !open,
        openVersionId: open?.id ?? null,
        /** People who may not approve this version: its author, editors and submitter. */
        excludedApprovers: [...new Set([v.createdBy, v.submittedBy, ...v.contributors].filter((x): x is string => !!x))],
      },
    };
  }

  async preview(p: Principal, id: string, opts: { assetId?: string; configuration?: string }) {
    const v = await this.version(p, id);
    const doc = { ...(v.document as unknown as MaintenanceProcedure), status: v.status } as MaintenanceProcedure;
    this.assertSchema(v);
    const templates = await this.templates(p.companyId, doc.equipmentTypes);
    const options = templates.flatMap((t) => (t.configurationOptions ?? []).map((o) => ({ ...o, templateKey: t.templateKey })));
    let configuration: Record<string, string> = Object.fromEntries(options.filter((o) => o.default ?? o.values[0]).map((o) => [o.key, (o.default ?? o.values[0])!]));
    let ctx: EngineeringContext | null = null;
    let asset: { id: string; assetTag?: string } | null = null;
    if (opts.assetId) {
      ctx = await this.client.call<EngineeringContext & { assetTag?: string }>('asset-service', `/v1/internal/assets/${encodeURIComponent(opts.assetId)}/engineering-context`, { companyId: p.companyId });
      if (!doc.equipmentTypes.includes(ctx.equipmentType)) throw new BadRequestException(`The procedure is for ${doc.equipmentTypes.join(', ')}, the asset is ${ctx.equipmentType}`);
      configuration = ctx.configuration;
      asset = { id: opts.assetId, assetTag: (ctx as { assetTag?: string }).assetTag };
    } else if (opts.configuration) {
      let parsed: unknown;
      try { parsed = JSON.parse(opts.configuration); } catch { throw new BadRequestException('configuration must be a JSON object'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new BadRequestException('configuration must be a JSON object');
      for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
        const o = options.find((x) => x.key === k);
        if (!o) throw new BadRequestException(`Unknown configuration option ${k}`);
        if (typeof val !== 'string' || !o.values.includes(val)) throw new BadRequestException(`${k} must be one of ${o.values.join(', ')}`);
        configuration[k] = val;
      }
    }
    const sections = renderInspectionForm(doc, configuration);
    const now = new Date().toISOString();
    return {
      versionId: v.id,
      version: v.version,
      status: v.status,
      asset,
      configuration,
      configurationOptions: options,
      sections,
      stepCount: sections.reduce((n, s) => n + s.steps.length, 0),
      hiddenStepCount: doc.sections.reduce((n, s) => n + s.steps.length, 0) - sections.reduce((n, s) => n + s.steps.length, 0),
      output: procedureOutput(doc, configuration),
      checklist: toFsmChecklist(doc, configuration),
      readiness: ctx ? checkProcedureReadiness(doc, ctx, now, { allowUnapprovedProcedure: true }) : null,
    };
  }

  async compare(p: Principal, fromId: string, toId: string) {
    const [a, b] = await Promise.all([this.version(p, fromId), this.version(p, toId)]);
    if (a.procedure.procedureKey !== b.procedure.procedureKey) throw new BadRequestException('Compare versions of the same procedure');
    const side = (v: Version) => ({ id: v.id, version: v.version, status: v.status, scope: v.procedure.companyId ? 'TENANT' : 'PLATFORM', documentSha256: v.documentSha256 });
    this.assertSchema(a);
    this.assertSchema(b);
    return { from: side(a), to: side(b), diff: compareProcedures(a.document as unknown as MaintenanceProcedure, b.document as unknown as MaintenanceProcedure) };
  }

  // ---------------------------------------------------------------- writes

  /** Start a tenant procedure from scratch (keys that exist on the platform are adopted instead). */
  async create(p: Principal, dto: { procedureKey: string; title: string; objective: string; equipmentType: string; requirementKeys: string[] }) {
    if (!KEY.test(dto.procedureKey)) throw new BadRequestException('procedureKey must look like AHU.PROC.COIL_CLEAN (upper case, dot separated)');
    const existing = await this.prisma.maintenanceProcedure.findMany({ where: { procedureKey: dto.procedureKey, OR: [{ companyId: null }, { companyId: p.companyId }] }, select: { companyId: true } });
    if (existing.some((e) => e.companyId)) throw new ConflictException(`Procedure ${dto.procedureKey} already exists in your organisation`);
    if (existing.length) throw new ConflictException(`${dto.procedureKey} is a platform procedure: adopt it instead`);
    const templates = await this.templates(p.companyId, [dto.equipmentType]);
    if (!templates.length) throw new BadRequestException(`No equipment template for ${dto.equipmentType}`);
    const known = await this.requirementKeys(p.companyId);
    const missing = dto.requirementKeys.filter((k) => !known.includes(k));
    if (missing.length) throw new BadRequestException(`Unknown requirements: ${missing.join(', ')}`);
    const doc = procedureSkeleton({ ...dto, version: '0.1.0' });
    return this.prisma.$transaction(async (tx) => {
      const proc = await tx.maintenanceProcedure.create({ data: { companyId: p.companyId, procedureKey: dto.procedureKey, title: dto.title, equipmentTypeKeys: [dto.equipmentType] } });
      return tx.maintenanceProcedureVersion.create({
        data: { procedureId: proc.id, version: doc.version, status: 'DRAFT', document: doc as unknown as Prisma.InputJsonValue, documentSha256: documentSha256(doc), createdBy: p.id, contributors: [p.id], changeNote: 'Created from the builder skeleton' },
        select: { id: true, version: true, status: true },
      });
    });
  }

  /** Copy the platform procedure into the tenant as a draft. It stays illustrative until an engineer says otherwise. */
  async adopt(p: Principal, procedureKey: string) {
    const platform = await this.prisma.maintenanceProcedure.findFirst({
      where: { companyId: null, procedureKey },
      include: { versions: { where: { status: { notIn: ['RETIRED', 'REJECTED'] } }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    const src = platform?.versions[0];
    if (!platform || !src) throw new NotFoundException(`Platform procedure ${procedureKey} not found`);
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, p.companyId, procedureKey);
      if (await tx.maintenanceProcedure.findFirst({ where: { companyId: p.companyId, procedureKey } })) throw new ConflictException(`${procedureKey} is already adopted: create a new version of it instead`);
      const proc = await tx.maintenanceProcedure.create({ data: { companyId: p.companyId, procedureKey, title: platform.title, equipmentTypeKeys: platform.equipmentTypeKeys } });
      const doc = { ...(src.document as unknown as MaintenanceProcedure), status: 'DRAFT', approval: null } as MaintenanceProcedure;
      return tx.maintenanceProcedureVersion.create({
        data: {
          procedureId: proc.id, version: src.version, status: 'DRAFT', document: doc as unknown as Prisma.InputJsonValue, documentSha256: documentSha256(doc),
          createdBy: p.id, contributors: [p.id], basedOnVersionId: src.id, changeNote: `Adopted from platform v${src.version}`,
        },
        select: { id: true, version: true, status: true },
      });
    });
  }

  /** Next draft of a tenant procedure, from its published version (or its newest version). */
  async newVersion(p: Principal, procedureKey: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, p.companyId, procedureKey);
      const proc = await tx.maintenanceProcedure.findFirst({ where: { companyId: p.companyId, procedureKey }, include: { versions: { orderBy: { createdAt: 'desc' } } } });
      if (!proc) throw new NotFoundException(`${procedureKey} is not a procedure of your organisation: adopt or create it first`);
      const open = proc.versions.find((v) => (OPEN as readonly string[]).includes(v.status));
      if (open) throw new ConflictException(`Version ${open.version} is still ${open.status}: finish or delete it first`);
      const base = proc.versions.find((v) => v.status === 'APPROVED') ?? proc.versions[0];
      if (!base) throw new ConflictException('The procedure has no version to start from');
      const version = nextProcedureVersion(proc.versions.map((v) => v.version));
      const doc = { ...(base.document as unknown as MaintenanceProcedure), version, status: 'DRAFT', approval: null } as MaintenanceProcedure;
      return tx.maintenanceProcedureVersion.create({
        data: {
          procedureId: proc.id, version, status: 'DRAFT', document: doc as unknown as Prisma.InputJsonValue, documentSha256: documentSha256(doc),
          createdBy: p.id, contributors: [p.id], basedOnVersionId: base.id,
        },
        select: { id: true, version: true, status: true },
      });
    });
  }

  /** Save the whole document of a draft. Invalid drafts are kept (with their issues); only submission requires a clean check. */
  async save(p: Principal, id: string, body: { document: unknown; changeNote?: string }) {
    if (!body.document || typeof body.document !== 'object' || Array.isArray(body.document)) throw new BadRequestException('document must be a JSON object');
    if (Buffer.byteLength(JSON.stringify(body.document)) > MAX_DOCUMENT_BYTES) throw new BadRequestException('The document is larger than 512 KB');
    const v = await this.version(p, id);
    this.assertTenant(v);
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') throw new ConflictException(`Version ${v.version} is ${v.status}: only drafts are edited${v.status === 'IN_REVIEW' ? ' (withdraw it first)' : ''}`);
    // Identity and workflow fields belong to the server, not the editor.
    const doc = { ...(body.document as Record<string, unknown>), schema: 'hvactor.assurance.maintenance-procedure/v1', procedureKey: v.procedure.procedureKey, version: v.version, status: 'DRAFT', approval: null };
    const sha = documentSha256(doc);
    await this.prisma.maintenanceProcedureVersion.update({
      where: { id },
      data: {
        document: doc as Prisma.InputJsonValue,
        documentSha256: sha,
        status: 'DRAFT',
        updatedBy: p.id,
        updatedAt: new Date(),
        contributors: v.contributors.includes(p.id) ? undefined : { push: p.id },
        ...(body.changeNote !== undefined ? { changeNote: body.changeNote.trim() || null } : {}),
      },
    });
    const { issues } = await this.assess(p.companyId, doc as unknown as MaintenanceProcedure);
    return { id, documentSha256: sha, unchanged: sha === v.documentSha256, issues };
  }

  async submit(p: Principal, id: string, changeNote?: string) {
    const v = await this.version(p, id);
    this.assertTenant(v);
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    const doc = v.document as unknown as MaintenanceProcedure;
    const { issues } = await this.assess(p.companyId, doc);
    const problems = this.submitProblems(doc, issues.filter((i) => i.level === 'ERROR'));
    const note = changeNote?.trim() || v.changeNote;
    if (!note) problems.push('Describe what changed and why (change note)');
    if (problems.length) throw new ConflictException({ message: 'The version cannot be submitted yet', problems });
    const r = await this.prisma.maintenanceProcedureVersion.updateMany({
      where: { id, status: v.status, documentSha256: v.documentSha256 },
      data: { status: 'IN_REVIEW', submittedBy: p.id, submittedAt: new Date(), changeNote: note },
    });
    if (r.count !== 1) throw new ConflictException('The version changed while submitting: reload and try again');
    return { id, status: 'IN_REVIEW' };
  }

  async withdraw(p: Principal, id: string) {
    const v = await this.version(p, id);
    this.assertTenant(v);
    if (v.status !== 'IN_REVIEW') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    if (p.id !== v.submittedBy && p.id !== v.createdBy) throw new ForbiddenException('Only the submitter or the author withdraws a version from review');
    await this.prisma.maintenanceProcedureVersion.update({ where: { id }, data: { status: 'DRAFT', submittedBy: null, submittedAt: null } });
    return { id, status: 'DRAFT' };
  }

  /**
   * Approve (publish) or reject a version under review. The approver must be another engineer
   * than its author, editors and submitter, every check must pass and every cited source must
   * be an APPROVED document. Publishing supersedes the previous published version.
   */
  async decide(p: Principal, id: string, decision: 'APPROVED' | 'REJECTED', comment?: string) {
    const v = await this.version(p, id);
    this.assertTenant(v);
    if (v.status !== 'IN_REVIEW') throw new ConflictException(`Version ${v.version} is ${v.status}`);
    const excluded = new Set([v.createdBy, v.submittedBy, ...v.contributors].filter(Boolean));
    if (excluded.has(p.id)) throw new ForbiddenException('You wrote, edited or submitted this version: another engineer must review it');
    if (decision === 'REJECTED' && !comment?.trim()) throw new BadRequestException('Say why the version is rejected');
    const doc = v.document as unknown as MaintenanceProcedure;
    let references: ReferenceStatus[] = [];
    if (decision === 'APPROVED') {
      const a = await this.assess(p.companyId, doc);
      references = a.references;
      const problems = this.approveProblems(a.issues.filter((i) => i.level === 'ERROR'), a.references);
      if (problems.length) throw new ConflictException({ message: 'The version cannot be approved', problems });
    }
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, p.companyId, v.procedure.procedureKey);
      const now = new Date();
      const approval = await tx.approval.create({
        data: {
          companyId: p.companyId, subjectType: 'PROCEDURE_VERSION', subjectId: v.id, decision, decidedBy: p.id, decidedRole: 'HVAC_ENGINEER',
          comment: comment?.trim() || null, sourceReferenceIds: references.map((r) => r.id ?? r.referenceKey), authoredBy: v.createdBy ?? v.submittedBy ?? 'unknown', subjectSha256: v.documentSha256,
        },
      });
      if (decision === 'REJECTED') {
        const r = await tx.maintenanceProcedureVersion.updateMany({ where: { id, status: 'IN_REVIEW', documentSha256: v.documentSha256 }, data: { status: 'REJECTED' } });
        if (r.count !== 1) throw new ConflictException('The version changed during review');
        return { id, status: 'REJECTED', approvalId: approval.id };
      }
      await tx.maintenanceProcedureVersion.updateMany({ where: { procedureId: v.procedureId, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
      const r = await tx.maintenanceProcedureVersion.updateMany({
        where: { id, status: 'IN_REVIEW', documentSha256: v.documentSha256 },
        data: { status: 'APPROVED', approvalId: approval.id, approvedBy: p.id, approvedAt: now },
      });
      if (r.count !== 1) throw new ConflictException('The version changed during review');
      await tx.maintenanceProcedure.update({ where: { id: v.procedureId }, data: { title: doc.title, equipmentTypeKeys: doc.equipmentTypes } });
      return { id, status: 'APPROVED', approvalId: approval.id };
    });
  }

  async remove(p: Principal, id: string) {
    const v = await this.version(p, id);
    this.assertTenant(v);
    if (v.status !== 'DRAFT' && v.status !== 'REJECTED') throw new ConflictException(`Version ${v.version} is ${v.status}: only drafts are deleted`);
    const [inspections, records] = await Promise.all([this.prisma.inspectionInstance.count({ where: { procedureVersionId: id } }), this.prisma.assuranceRecord.count({ where: { procedureVersionId: id } })]);
    if (inspections || records) throw new ConflictException('The version is used by inspections or records');
    return this.prisma.$transaction(async (tx) => {
      await tx.maintenanceProcedureVersion.updateMany({ where: { basedOnVersionId: id }, data: { basedOnVersionId: null } });
      await tx.maintenanceProcedureVersion.delete({ where: { id } });
      const left = await tx.maintenanceProcedureVersion.count({ where: { procedureId: v.procedureId } });
      if (!left) await tx.maintenanceProcedure.delete({ where: { id: v.procedureId } });
      return { id, deleted: true, procedureDeleted: left === 0 };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async version(p: Principal, id: string): Promise<Version> {
    const v = await this.prisma.maintenanceProcedureVersion.findFirst({
      where: { id, procedure: { OR: [{ companyId: p.companyId }, { companyId: null }] } },
      include: { procedure: true },
    });
    if (!v) throw new NotFoundException('Procedure version not found');
    return v;
  }

  /** Preview and comparison need a document that matches the schema (a draft may not, yet). */
  private assertSchema(v: Version) {
    const r = validate('maintenanceProcedure', v.document);
    if (!r.valid) throw new UnprocessableEntityException({ message: `Version ${v.version} does not match the procedure schema yet`, issues: r.errors.slice(0, 20) });
  }

  private assertTenant(v: Version) {
    if (v.procedure.companyId === null) throw new ForbiddenException('Platform procedures are not edited: adopt the procedure into your organisation first');
  }

  /** One builder write at a time per (tenant, procedure key). */
  private lock(tx: Tx, companyId: string, procedureKey: string) {
    return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`procedure:${companyId}:${procedureKey}`}))`;
  }

  private submitProblems(doc: MaintenanceProcedure, errors: ProcedureIssue[]): string[] {
    const out: string[] = [];
    if (errors.length) out.push(`${errors.length} check error(s) to fix`);
    if (doc && (doc as { illustrative?: unknown }).illustrative !== false) out.push('Clear "illustrative": confirm this is your organisation\'s engineering content, not an example');
    if (!Array.isArray(doc?.references) || !doc.references.length) out.push('Cite at least one source document');
    return out;
  }

  private approveProblems(errors: ProcedureIssue[], references: ReferenceStatus[]): string[] {
    const out: string[] = [];
    if (errors.length) out.push(`${errors.length} check error(s): the catalogue changed since submission`);
    if (!references.length) out.push('No source is cited');
    for (const r of references) if (r.status !== 'APPROVED') out.push(`Source ${r.referenceKey} is ${r.status === 'NOT_IN_CATALOGUE' ? 'not in the document catalogue' : r.status}: register and approve it first`);
    return out;
  }

  /** Checks against the templates and the catalogue, plus the status of every cited source. */
  private async assess(companyId: string, doc: MaintenanceProcedure): Promise<{ issues: ProcedureIssue[]; references: ReferenceStatus[] }> {
    const types = Array.isArray(doc?.equipmentTypes) ? doc.equipmentTypes.filter((t): t is string => typeof t === 'string').slice(0, 20) : [];
    const refKeys = Array.isArray(doc?.references) ? [...new Set(doc.references.map((r) => r?.referenceKey).filter((k): k is string => typeof k === 'string'))].slice(0, 100) : [];
    const [templates, requirementKeys, ruleKeys, references] = await Promise.all([
      this.templates(companyId, types),
      this.requirementKeys(companyId),
      this.client.call<{ ruleKey: string }[]>('monitoring-service', '/v1/rules', { companyId }).then((r) => r.map((x) => x.ruleKey)),
      refKeys.length ? this.client.call<ReferenceStatus[]>('asset-service', '/v1/internal/references/status', { companyId, query: { keys: refKeys.join(',') } }) : Promise.resolve([]),
    ]);
    const issues = checkProcedure(doc, { templates, requirementKeys, ruleKeys });
    for (const r of references) if (r.status !== 'APPROVED') issues.push({ level: 'WARNING', path: '/references', message: `Source ${r.referenceKey} is ${r.status === 'NOT_IN_CATALOGUE' ? 'not in the document catalogue' : r.status}: it must be APPROVED before this version can be approved` });
    return { issues, references };
  }

  private templates(companyId: string, types: string[]): Promise<EquipmentTemplate[]> {
    if (!types.length) return Promise.resolve([]);
    return this.client.call<EquipmentTemplate[]>('asset-service', '/v1/internal/templates', { companyId, query: { equipmentTypes: types.join(',') } });
  }

  private async requirementKeys(companyId: string): Promise<string[]> {
    const rows = await this.prisma.maintenanceRequirement.findMany({ where: { OR: [{ companyId: null }, { companyId }] }, select: { requirementKey: true } });
    return [...new Set(rows.map((r) => r.requirementKey))];
  }
}
