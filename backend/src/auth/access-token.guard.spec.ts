import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import { AccessTokenGuard } from './access-token.guard';
import { ALLOW_PASSWORD_CHANGE_PENDING } from './allow-password-change.decorator';
import { PrismaService } from '../prisma/prisma.service';

class Routes {}
const other = () => 'other';
const allowed = () => 'allowed';
// Équivalent de @AllowPasswordChangePending() posé sur la route.
Reflect.defineMetadata(ALLOW_PASSWORD_CHANGE_PENDING, true, allowed);

describe('AccessTokenGuard — mot de passe initial', () => {
  const prismaMock = { user: { findUnique: jest.fn() } };
  let guard: AccessTokenGuard;
  let token: string;

  const contextFor = (
    handler: () => string,
  ): { context: ExecutionContext; request: Record<string, unknown> } => {
    const request: Record<string, unknown> = {
      headers: { authorization: `Bearer ${token}` },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => handler,
      getClass: () => Routes,
    } as unknown as ExecutionContext;
    return { context, request };
  };

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'a'.repeat(40);
    token = jwt.sign({ sub: 'user-1' }, process.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new AccessTokenGuard(
      prismaMock as unknown as PrismaService,
      new Reflector(),
    );
  });

  const user = (mustChangePassword: boolean) => ({
    id: 'user-1',
    email: 'employe@example.test',
    status: 'ACTIVE',
    mustChangePassword,
    roles: [],
  });

  it('bloque toutes les routes tant que le mot de passe initial n’est pas changé', async () => {
    prismaMock.user.findUnique.mockResolvedValue(user(true));
    await expect(
      guard.canActivate(contextFor(other).context),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('autorise le changement de mot de passe et la lecture de la session', async () => {
    prismaMock.user.findUnique.mockResolvedValue(user(true));
    const { context, request } = contextFor(allowed);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(
      (request.user as { mustChangePassword: boolean }).mustChangePassword,
    ).toBe(true);
  });

  it('autorise tout une fois le mot de passe changé', async () => {
    prismaMock.user.findUnique.mockResolvedValue(user(false));
    await expect(guard.canActivate(contextFor(other).context)).resolves.toBe(
      true,
    );
  });
});
