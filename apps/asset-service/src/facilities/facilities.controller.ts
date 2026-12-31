import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';
import { ORGANIZATION_LIMITS } from '../organizations/limits';

export class CreateFacilityDto {
  @ApiProperty({ description: 'The organisation the facility (branch) belongs to' }) @IsString() organizationId!: string;
  @ApiProperty({ example: 'HQ-01' }) @IsString() @Matches(/^[A-Z0-9][A-Z0-9_-]{1,39}$/) code!: string;
  @ApiProperty({ example: 'Head office' }) @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiProperty({ example: 'Asia/Colombo', description: 'IANA time zone' }) @IsString() timezone!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() facilityType?: string;
  @ApiPropertyOptional({ description: 'FSM customer id (soft reference)' }) @IsOptional() @IsString() customerId?: string;
}

export class MoveFacilityDto {
  @ApiProperty() @IsString() organizationId!: string;
}

export class CreateBuildingDto {
  @ApiProperty() @IsString() @Matches(/^[A-Z0-9][A-Z0-9_-]{0,39}$/) code!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() buildingType?: string;
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

@ApiTags('facilities')
@ApiBearerAuth()
@Controller('v1/facilities')
export class FacilitiesController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  @ApiQuery({ name: 'organizationId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('organizationId') organizationId?: string) {
    return this.prisma.facility.findMany({
      where: { companyId: p.companyId, ...(organizationId ? { organizationId } : {}) },
      orderBy: { code: 'asc' },
      include: {
        organization: { select: { id: true, code: true, name: true } },
        _count: { select: { assets: { where: { status: { not: 'DECOMMISSIONED' } } }, buildings: true } },
      },
    });
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const f = await this.prisma.facility.findFirst({
      where: { id, companyId: p.companyId },
      include: { organization: { select: { id: true, code: true, name: true } }, buildings: { orderBy: { code: 'asc' } } },
    });
    if (!f) throw new NotFoundException('Facility not found');
    return f;
  }

  @Post()
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  async create(@CurrentPrincipal() p: Principal, @Body() dto: CreateFacilityDto) {
    if (!validTimeZone(dto.timezone)) throw new BadRequestException(`Unknown time zone ${dto.timezone}`);
    await this.roomInOrganization(p, dto.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.facility.create({ data: { ...dto, companyId: p.companyId, createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'facility', entityId: f.id, action: 'CREATE', after: f });
      return f;
    });
  }

  /** Moves a facility to another organisation of the tenant (e.g. out of "Unassigned sites"). */
  @Post(':id/organization')
  @HttpCode(200)
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR')
  async move(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: MoveFacilityDto) {
    const before = await this.prisma.facility.findFirst({ where: { id, companyId: p.companyId } });
    if (!before) throw new NotFoundException('Facility not found');
    if (before.organizationId === dto.organizationId) return before;
    await this.roomInOrganization(p, dto.organizationId);
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.facility.update({ where: { id }, data: { organizationId: dto.organizationId } });
      await this.audit.record(tx, p, { entityType: 'facility', entityId: f.id, action: 'UPDATE', before, after: f });
      return f;
    });
  }

  /** The organisation is the tenant's and has a free place (the database trigger re-checks under a lock). */
  private async roomInOrganization(p: Principal, organizationId: string) {
    const org = await this.prisma.organization.findFirst({ where: { id: organizationId, companyId: p.companyId }, include: { _count: { select: { facilities: true } } } });
    if (!org) throw new BadRequestException('organizationId does not belong to your company');
    const max = ORGANIZATION_LIMITS.facilitiesPerOrganization;
    if (org._count.facilities >= max) throw new ConflictException(`${org.name} already has ${org._count.facilities} facilities, the most an organization can have (${max})`);
  }

  @Post(':id/buildings')
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  async addBuilding(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CreateBuildingDto) {
    const f = await this.prisma.facility.findFirst({ where: { id, companyId: p.companyId } });
    if (!f) throw new NotFoundException('Facility not found');
    return this.prisma.$transaction(async (tx) => {
      const b = await tx.building.create({ data: { ...dto, companyId: p.companyId, facilityId: id } });
      await this.audit.record(tx, p, { entityType: 'building', entityId: b.id, action: 'CREATE', after: b });
      return b;
    });
  }
}
