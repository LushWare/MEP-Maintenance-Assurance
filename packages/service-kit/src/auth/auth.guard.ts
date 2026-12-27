import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC, REQUIRED_ROLES, SERVICE_ONLY } from './decorators';
import { hasAnyRole, type AssuranceRoleName, type Principal } from './principal';
import { AuthError, TokenVerifier } from './token-verifier';

interface AuthRequest {
  headers: Record<string, string | string[] | undefined>;
  principal?: Principal;
}

/** Global guard: every route needs a valid token unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TokenVerifier) private readonly verifier: TokenVerifier,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    const header = req.headers.authorization;
    const value = Array.isArray(header) ? header[0] : header;
    const match = value?.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) throw new UnauthorizedException('Bearer token required');

    let principal: Principal;
    try {
      principal = await this.verifier.verify(match[1]);
    } catch (e) {
      if (e instanceof AuthError) {
        if (e.status === 403) throw new ForbiddenException(e.message);
        throw new UnauthorizedException(e.message);
      }
      throw e;
    }
    req.principal = principal;

    const serviceOnly = this.reflector.getAllAndOverride<boolean>(SERVICE_ONLY, targets);
    if (serviceOnly && principal.kind !== 'service') throw new ForbiddenException('Internal endpoint');

    const roles = this.reflector.getAllAndOverride<AssuranceRoleName[]>(REQUIRED_ROLES, targets) ?? [];
    if (roles.length && (principal.kind !== 'user' || !hasAnyRole(principal, roles))) {
      throw new ForbiddenException(`Requires one of: ${roles.join(', ')}`);
    }
    return true;
  }
}
