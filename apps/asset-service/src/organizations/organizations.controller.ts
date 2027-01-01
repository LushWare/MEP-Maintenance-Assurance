import { Body, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';
import { ORGANIZATION_LIMITS } from './limits';

export class CreateOrganizationDto {
  @ApiProperty({ example: 'CITY-HOSP' }) @IsString() @Matches(/^[A-Z0-9][A-Z0-9_-]{1,39}$/) code!: string;
  @ApiProperty({ example: 'City Hospital Group' }) @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiPropertyOptional({ example: 'Healthcare' }) @IsOptional() @IsString() @MaxLength(120) sector?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

/**
 * Client organisations (ADR-101). An organisation groups the facilities of one infrastructure; the
 * portal shows one at a time. At most 3 facilities per organisation, 6 equipment per facility.
 */
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1/organizations')
export class OrganizationsController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentPrincipal() p: Principal) {
    const rows = await this.prisma.organization.findMany({
      where: { companyId: p.companyId },
      orderBy: { name: 'asc' },
      include: { facilities: { select: { _count: { select: { assets: { where: { status: { not: 'DECOMMISSIONED' } } } } } } } },
    });
    return {
      limits: ORGANIZATION_LIMITS,
      organizations: rows.map(({ facilities, ...o }) => ({
        ...o,
        facilityCount: facilities.length,
        equipmentCount: facilities.reduce((n, f) => n + f._count.assets, 0),
      })),
    };
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const o = await this.prisma.organization.findFirst({
      where: { id, companyId: p.companyId },
      include: { facilities: { orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } } },
    });
    if (!o) throw new NotFoundException('Organization not found');
    return { ...o, limits: ORGANIZATION_LIMITS };
  }

  @Post()
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR')
  async create(@CurrentPrincipal() p: Principal, @Body() dto: CreateOrganizationDto) {
    return this.prisma.$transaction(async (tx) => {
      const o = await tx.organization.create({ data: { ...dto, companyId: p.companyId, createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'organization', entityId: o.id, action: 'CREATE', after: o });
      return o;
    });
  }
}
