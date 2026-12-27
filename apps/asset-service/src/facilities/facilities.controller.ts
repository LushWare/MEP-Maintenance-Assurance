import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentPrincipal, PrismaService, Roles, type Principal } from '@tscrm/service-kit';
import { AuditService } from '../audit.service';

export class CreateFacilityDto {
  @ApiProperty({ example: 'HQ-01' }) @IsString() @Matches(/^[A-Z0-9][A-Z0-9_-]{1,39}$/) code!: string;
  @ApiProperty({ example: 'Head office' }) @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiProperty({ example: 'Asia/Colombo', description: 'IANA time zone' }) @IsString() timezone!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() facilityType?: string;
  @ApiPropertyOptional({ description: 'FSM customer id (soft reference)' }) @IsOptional() @IsString() customerId?: string;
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
  list(@CurrentPrincipal() p: Principal) {
    return this.prisma.facility.findMany({
      where: { companyId: p.companyId },
      orderBy: { code: 'asc' },
      include: { _count: { select: { assets: true, buildings: true } } },
    });
  }

  @Get(':id')
  async get(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    const f = await this.prisma.facility.findFirst({ where: { id, companyId: p.companyId }, include: { buildings: { orderBy: { code: 'asc' } } } });
    if (!f) throw new NotFoundException('Facility not found');
    return f;
  }

  @Post()
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  async create(@CurrentPrincipal() p: Principal, @Body() dto: CreateFacilityDto) {
    if (!validTimeZone(dto.timezone)) throw new BadRequestException(`Unknown time zone ${dto.timezone}`);
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.facility.create({ data: { ...dto, companyId: p.companyId, createdBy: p.id } });
      await this.audit.record(tx, p, { entityType: 'facility', entityId: f.id, action: 'CREATE', after: f });
      return f;
    });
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
