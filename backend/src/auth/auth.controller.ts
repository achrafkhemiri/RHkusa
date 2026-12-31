import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AccessTokenGuard } from './access-token.guard';
import { AccountService } from './account.service';
import { AllowPasswordChangePending } from './allow-password-change.decorator';
import { AuthService } from './auth.service';
import type { AuthenticatedUser } from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { UpdateAccountDto } from './dto/update-account.dto';

interface RequestWithCookies {
  cookies?: Record<string, unknown>;
}

const REFRESH_COOKIE = 'erp_refresh_token';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly accounts: AccountService,
  ) {}

  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const identifier = dto.identifier ?? dto.email;
    if (!identifier?.trim()) {
      throw new BadRequestException('Enter your username or email address');
    }
    const result = await this.authService.login(identifier, dto.password);
    this.setRefreshCookie(response, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('refresh')
  async refresh(
    @Req() request: RequestWithCookies,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.[REFRESH_COOKIE];
    if (typeof refreshToken !== 'string') {
      return this.clearAndReject(response);
    }

    const result = await this.authService.refresh(refreshToken);
    this.setRefreshCookie(response, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('logout')
  async logout(
    @Req() request: RequestWithCookies,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken = request.cookies?.[REFRESH_COOKIE];
    await this.authService.logout(
      typeof refreshToken === 'string' ? refreshToken : undefined,
    );
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    return { message: 'Logged out' };
  }

  /** Changement du mot de passe (obligatoire à la première connexion). */
  @Post('change-password')
  @UseGuards(AccessTokenGuard)
  @AllowPasswordChangePending()
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
    );
    this.setRefreshCookie(response, result.refreshToken);
    return { accessToken: result.accessToken, user: result.user };
  }

  /** Identifiants de connexion et nom affiché du compte connecté. */
  @Get('account')
  @UseGuards(AccessTokenGuard)
  @AllowPasswordChangePending()
  account(@CurrentUser() user: AuthenticatedUser) {
    return this.accounts.profile(user);
  }

  /** Super administrateur : nom d'utilisateur, e-mail (mot de passe actuel exigé) et nom affiché. */
  @Patch('account')
  @UseGuards(AccessTokenGuard)
  updateAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAccountDto,
  ) {
    return this.accounts.update(user, dto);
  }

  @Get('me')
  @UseGuards(AccessTokenGuard)
  @AllowPasswordChangePending()
  me(@CurrentUser() user: AuthenticatedUser): AuthenticatedUser {
    return user;
  }

  private setRefreshCookie(response: Response, token: string): void {
    response.cookie(REFRESH_COOKIE, token, {
      ...this.cookieOptions(),
      maxAge:
        this.getPositiveInteger('JWT_REFRESH_TTL_DAYS') * 24 * 60 * 60 * 1000,
    });
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/auth',
    };
  }

  private getPositiveInteger(name: string): number {
    const rawValue = process.env[name];
    if (!rawValue) {
      throw new Error(`${name} must be configured`);
    }
    const value = Number(rawValue);
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer`);
    }
    return value;
  }

  private clearAndReject(response: Response): never {
    response.clearCookie(REFRESH_COOKIE, this.cookieOptions());
    throw new UnauthorizedException('Refresh token cookie is missing');
  }
}
