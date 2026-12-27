import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AssuranceRoleName, Principal } from './principal';

export const IS_PUBLIC = 'mep:isPublic';
export const REQUIRED_ROLES = 'mep:roles';
export const SERVICE_ONLY = 'mep:serviceOnly';

/** No bearer token required (health checks, gateway uplink with its own credential). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

/** Caller must hold at least one of these assurance roles. Service tokens never satisfy this. */
export const Roles = (...roles: AssuranceRoleName[]): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_ROLES, roles);

/** Internal endpoint: only other assurance services (service tokens) may call it. */
export const ServiceOnly = (): MethodDecorator & ClassDecorator => SetMetadata(SERVICE_ONLY, true);

export const CurrentPrincipal = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal => {
  const req = ctx.switchToHttp().getRequest<{ principal?: Principal }>();
  if (!req.principal) throw new Error('CurrentPrincipal used on a public route');
  return req.principal;
});
