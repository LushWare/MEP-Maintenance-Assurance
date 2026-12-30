import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Roles, type Principal } from '@tscrm/service-kit';
import { CommissionDataPointDto, CreateCalibrationDto, CreateDeviceDto, DataPointDetailsDto, UpdateDeviceDto, VerifyCommissioningDto } from './devices.dto';
import { DevicesService } from './devices.service';

/** Field devices, calibrations and sensor commissioning (Phase 6). */
@ApiTags('devices')
@ApiBearerAuth()
@Controller('v1')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get('devices')
  @ApiQuery({ name: 'gatewayId', required: false })
  list(@CurrentPrincipal() p: Principal, @Query('gatewayId') gatewayId?: string) {
    return this.devices.listDevices(p, gatewayId);
  }

  @Post('devices')
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  create(@CurrentPrincipal() p: Principal, @Body() dto: CreateDeviceDto) {
    return this.devices.createDevice(p, dto);
  }

  @Post('devices/:id')
  @HttpCode(200)
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  update(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: UpdateDeviceDto) {
    return this.devices.updateDevice(p, id, dto);
  }

  @Post('data-points/:id/details')
  @HttpCode(200)
  @Roles('SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  details(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: DataPointDetailsDto) {
    return this.devices.dataPointDetails(p, id, dto);
  }

  @Get('calibrations')
  @ApiQuery({ name: 'dataPointId', required: true })
  calibrations(@CurrentPrincipal() p: Principal, @Query('dataPointId') dataPointId: string) {
    return this.devices.calibrations(p, dataPointId);
  }

  /** Records a calibration (append-only). Calibration due dates drive CALIBRATION_OVERDUE in sensor health. */
  @Post('calibrations')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  calibrate(@CurrentPrincipal() p: Principal, @Body() dto: CreateCalibrationDto) {
    return this.devices.createCalibration(p, dto);
  }

  /** Runs the commissioning checks on a data point now and stores the result (PASSED or FAILED). */
  @Post('data-points/:id/commissioning')
  @Roles('TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  commission(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: CommissionDataPointDto) {
    return this.devices.commission(p, id, dto);
  }

  @Get('commissioning')
  @ApiQuery({ name: 'dataPointId', required: false })
  @ApiQuery({ name: 'assetId', required: false })
  records(@CurrentPrincipal() p: Principal, @Query('dataPointId') dataPointId?: string, @Query('assetId') assetId?: string) {
    return this.devices.records(p, { dataPointId, assetId });
  }

  @Get('commissioning/:id')
  record(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.devices.record(p, id);
  }

  /** Accept or reject a commissioning record. Not by its performer; never accepts a failed one. */
  @Post('commissioning/:id/verify')
  @HttpCode(200)
  @Roles('MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER')
  verify(@CurrentPrincipal() p: Principal, @Param('id') id: string, @Body() dto: VerifyCommissioningDto) {
    return this.devices.verify(p, id, dto);
  }

  /** Commissioning status of every point mapped to the asset. */
  @Get('assets/:assetId/commissioning')
  assetStatus(@CurrentPrincipal() p: Principal, @Param('assetId') assetId: string) {
    return this.devices.assetCommissioning(p.companyId, assetId);
  }
}
