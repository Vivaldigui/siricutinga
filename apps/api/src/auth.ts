import {
  Body,
  CanActivate,
  Controller,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Post,
  Req,
  Res,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Reflector } from "@nestjs/core";
import { ApiTags } from "@nestjs/swagger";
import argon2 from "argon2";
import { IsEmail, IsString, MinLength } from "class-validator";
import { signHmac } from "@sucupira/shared";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { PrismaService, RedisService } from "./platform.js";

export type AuthPrincipal = {
  sub: string;
  workspaceId: string;
  role: string;
  permissions: string[];
  email: string;
};

type AuthenticatedRequest = Request & { user?: AuthPrincipal };

export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
export const RequirePermission = (...permissions: string[]) => SetMetadata("permissions", permissions);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const cookie = request.cookies?.crm_access as string | undefined;
    const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    const token = cookie ?? bearer;
    if (!token) throw new UnauthorizedException("Faça login para continuar");
    try {
      request.user = await this.jwt.verifyAsync<AuthPrincipal>(token, { secret: process.env.JWT_ACCESS_SECRET });
      return true;
    } catch {
      throw new UnauthorizedException("Sessão expirada ou inválida");
    }
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const required = this.reflector.getAllAndOverride<string[]>("permissions", [context.getHandler(), context.getClass()]) ?? [];
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new UnauthorizedException();
    if (user.permissions.includes("*") || required.every((permission) => user.permissions.includes(permission))) return true;
    throw new ForbiddenException("Seu perfil não permite esta ação");
  }
}

class LoginDto {
  @IsString() workspace = "sucupira-naturale";
  @IsEmail() email!: string;
  @IsString() @MinLength(8) password!: string;
}

class RefreshDto { @IsString() refreshToken = ""; }
class ForgotPasswordDto { @IsEmail() email!: string; @IsString() workspace = "sucupira-naturale"; }
class ResetPasswordDto { @IsString() token!: string; @IsString() @MinLength(12) password!: string; }

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
  ) {}

  private hashToken(token: string) { return createHash("sha256").update(token).digest("hex"); }

  private async issueTokens(principal: AuthPrincipal, request: Request) {
    const accessToken = await this.jwt.signAsync(principal, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: "15m" });
    const refreshToken = await this.jwt.signAsync({ sub: principal.sub, workspaceId: principal.workspaceId, nonce: randomBytes(16).toString("hex") }, {
      secret: process.env.JWT_REFRESH_SECRET,
      expiresIn: "7d",
    });
    await this.prisma.refreshSession.create({
      data: {
        workspaceId: principal.workspaceId,
        userId: principal.sub,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
        ipAddress: request.ip,
        userAgent: request.headers["user-agent"],
      },
    });
    return { accessToken, refreshToken };
  }

  async login(input: LoginDto, request: Request) {
    const throttleKey = `auth:login:${request.ip}:${input.email.toLowerCase()}`;
    try {
      await this.redis.ensureConnected();
      const attempts = await this.redis.client.incr(throttleKey);
      if (attempts === 1) await this.redis.client.expire(throttleKey, 900);
      if (attempts > 8) throw new HttpException("Muitas tentativas. Aguarde 15 minutos.", HttpStatus.TOO_MANY_REQUESTS);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === HttpStatus.TOO_MANY_REQUESTS) throw error;
    }

    const workspace = await this.prisma.workspace.findUnique({ where: { slug: input.workspace } });
    if (!workspace) throw new UnauthorizedException("Credenciais inválidas");
    const user = await this.prisma.user.findUnique({
      where: { workspaceId_email: { workspaceId: workspace.id, email: input.email.toLowerCase() } },
    });
    if (!user?.active || !(await argon2.verify(user.passwordHash, input.password))) {
      throw new UnauthorizedException("Credenciais inválidas");
    }
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } } });
    const role = member ? await this.prisma.role.findUnique({ where: { id: member.roleId } }) : null;
    if (!role) throw new UnauthorizedException("Usuário sem perfil no workspace");
    const principal: AuthPrincipal = {
      sub: user.id,
      workspaceId: workspace.id,
      role: role.code,
      permissions: role.permissions as string[],
      email: user.email,
    };
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.redis.client.del(throttleKey).catch(() => undefined);
    return { ...(await this.issueTokens(principal, request)), user: { id: user.id, name: user.name, email: user.email, role: role.code } };
  }

  async refresh(token: string, request: Request) {
    if (!token) throw new UnauthorizedException("Refresh token ausente");
    let payload: { sub: string; workspaceId: string };
    try { payload = await this.jwt.verifyAsync(token, { secret: process.env.JWT_REFRESH_SECRET }); }
    catch { throw new UnauthorizedException("Refresh token inválido"); }
    const session = await this.prisma.refreshSession.findUnique({ where: { tokenHash: this.hashToken(token) } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw new UnauthorizedException("Sessão revogada");
    await this.prisma.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: payload.workspaceId, userId: payload.sub } } });
    const role = member ? await this.prisma.role.findUnique({ where: { id: member.roleId } }) : null;
    if (!user?.active || !role) throw new UnauthorizedException();
    return this.issueTokens({ sub: user.id, workspaceId: payload.workspaceId, role: role.code, permissions: role.permissions as string[], email: user.email }, request);
  }

  async logout(refreshToken: string) {
    if (refreshToken) {
      await this.prisma.refreshSession.updateMany({ where: { tokenHash: this.hashToken(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
    }
  }

  async forgotPassword(input: ForgotPasswordDto) {
    const workspace = await this.prisma.workspace.findUnique({ where: { slug: input.workspace } });
    const user = workspace ? await this.prisma.user.findUnique({ where: { workspaceId_email: { workspaceId: workspace.id, email: input.email.toLowerCase() } } }) : null;
    if (!user) return { message: "Se a conta existir, as instruções serão enviadas." };
    const token = randomBytes(32).toString("base64url");
    const record = await this.prisma.passwordResetToken.create({ data: { workspaceId: user.workspaceId, userId: user.id, tokenHash: this.hashToken(token), expiresAt: new Date(Date.now() + 3_600_000) } });
    const destination = process.env.PASSWORD_RESET_WEBHOOK_URL;
    const secret = process.env.PASSWORD_RESET_WEBHOOK_SECRET;
    if (destination && secret) {
      const eventId = randomUUID();
      const timestamp = String(Date.now());
      const body = JSON.stringify({ eventId, eventType: "password.reset.requested", occurredAt: new Date().toISOString(), workspaceId: user.workspaceId, recipient: user.email, resetUrl: `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?token=${encodeURIComponent(token)}`, expiresAt: record.expiresAt.toISOString() });
      const signature = signHmac(body, secret, timestamp);
      try {
        const response = await fetch(destination, { method: "POST", headers: { "content-type": "application/json", "x-event-id": eventId, "x-timestamp": timestamp, "x-signature": signature }, body, signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch {
        await this.prisma.auditLog.create({ data: { workspaceId: user.workspaceId, action: "PASSWORD_RESET_DELIVERY_FAILED", entityType: "password_reset", entityId: record.id, metadata: { destinationConfigured: true } } });
      }
    }
    return { message: "Se a conta existir, as instruções serão enviadas.", ...(process.env.NODE_ENV === "development" ? { developmentToken: token } : {}) };
  }

  async resetPassword(input: ResetPasswordDto) {
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: this.hashToken(input.token) } });
    if (!record || record.usedAt || record.expiresAt < new Date()) throw new UnauthorizedException("Link inválido ou expirado");
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.refreshSession.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { message: "Senha alterada com sucesso" };
  }
}

function setAuthCookies(response: Response, tokens: { accessToken: string; refreshToken: string }) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
  response.cookie("crm_access", tokens.accessToken, { httpOnly: true, secure, sameSite: "lax", maxAge: 15 * 60_000, path: "/" });
  response.cookie("crm_refresh", tokens.refreshToken, { httpOnly: true, secure, sameSite: "lax", maxAge: 7 * 86_400_000, path: "/api/auth" });
}

@ApiTags("Autenticação")
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post("login")
  async login(@Body() body: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.login(body, request);
    setAuthCookies(response, result);
    return { user: result.user };
  }
  @Post("refresh")
  async refresh(@Body() body: RefreshDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = body.refreshToken || request.cookies?.crm_refresh;
    const result = await this.auth.refresh(token, request);
    setAuthCookies(response, result);
    return { ok: true };
  }
  @UseGuards(AuthGuard)
  @Post("logout")
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request.cookies?.crm_refresh ?? "");
    response.clearCookie("crm_access", { path: "/" });
    response.clearCookie("crm_refresh", { path: "/api/auth" });
    return { ok: true };
  }
  @Post("password/forgot") forgot(@Body() body: ForgotPasswordDto) { return this.auth.forgotPassword(body); }
  @Post("password/reset") reset(@Body() body: ResetPasswordDto) { return this.auth.resetPassword(body); }
}
