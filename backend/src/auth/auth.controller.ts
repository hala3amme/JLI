import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { changePasswordSchema, loginSchema, recoveryCodeSchema, totpCodeSchema } from '@jli/shared';
import { FastifyReply, FastifyRequest } from 'fastify';
import { AllowPasswordChange, CurrentCtx, Ctx, Public, Stages, AllowInViewAs } from '../common/context';
import { parse } from '../common/parse';
import { config } from '../config';
import { AuthService } from './auth.service';

@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    const { username, password } = parse(loginSchema, body);
    const r = await this.auth.login(username, password, req.ip, String(req.headers['user-agent'] ?? ''));
    res.setCookie(config.cookieName, r.token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.cookieSecure,
      path: '/',
      maxAge: 15 * 60,
    });
    return { stage: r.stage, mustChangePassword: r.mustChangePassword };
  }

  @Stages('enroll_2fa')
  @Post('2fa/enroll/start')
  @HttpCode(200)
  start(@CurrentCtx() ctx: Ctx) {
    return this.auth.startEnrollment(ctx);
  }

  @Stages('enroll_2fa')
  @Post('2fa/enroll/confirm')
  @HttpCode(200)
  confirm(@CurrentCtx() ctx: Ctx, @Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply) {
    const { code } = parse(totpCodeSchema, body);
    return this.auth.confirmEnrollment(ctx, code).then((r) => {
      this.extendCookie(res);
      return r;
    });
  }

  @Stages('password_ok')
  @Post('2fa/verify')
  @HttpCode(200)
  async verify(@CurrentCtx() ctx: Ctx, @Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply) {
    const { code } = parse(totpCodeSchema, body);
    await this.auth.verifyCode(ctx, code);
    this.extendCookie(res);
    return { ok: true };
  }

  @Stages('password_ok')
  @Post('2fa/recover')
  @HttpCode(200)
  async recover(@CurrentCtx() ctx: Ctx, @Body() body: unknown, @Res({ passthrough: true }) res: FastifyReply) {
    const { recoveryCode } = parse(recoveryCodeSchema, body);
    await this.auth.useRecoveryCode(ctx, recoveryCode);
    this.extendCookie(res);
    return { ok: true };
  }

  @AllowPasswordChange()
  @Post('password')
  @HttpCode(200)
  async password(@CurrentCtx() ctx: Ctx, @Body() body: unknown) {
    const { newPassword } = parse(changePasswordSchema, body);
    await this.auth.changePassword(ctx, newPassword);
    return { ok: true };
  }

  @Stages('password_ok', 'enroll_2fa', 'active')
  @AllowPasswordChange()
  @AllowInViewAs()
  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentCtx() ctx: Ctx, @Res({ passthrough: true }) res: FastifyReply) {
    await this.auth.logout(ctx);
    res.clearCookie(config.cookieName, { path: '/' });
    return { ok: true };
  }

  @Stages('password_ok', 'enroll_2fa', 'active')
  @AllowPasswordChange()
  @Get('me')
  me(@CurrentCtx() ctx: Ctx) {
    return this.auth.me(ctx);
  }

  private extendCookie(res: FastifyReply) {
    // The token is unchanged; only the cookie lifetime grows with the session.
    const token = (res.request.cookies as Record<string, string>)[config.cookieName];
    res.setCookie(config.cookieName, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.sessionHours * 3600,
    });
  }
}
