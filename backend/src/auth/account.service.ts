import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { ADMIN_ROLE_CODE } from '../configuration/configuration.permissions';
import { normalizeUsername } from '../common/username';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from './auth.types';
import { UpdateAccountDto } from './dto/update-account.dto';

/** Compte de l'utilisateur connecté, tel que l'affiche « Mon profil ». */
export interface AccountProfile {
  username: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  /** Le compte a une fiche employé : son nom affiché est celui de la fiche. */
  hasEmployee: boolean;
  /** Le super administrateur règle lui-même ses identifiants de connexion et son nom. */
  canEdit: boolean;
}

/** Texte saisi : espaces retirés, vide = null. */
function optionalText(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value.trim().replace(/\s+/g, ' ') || null;
}

/**
 * Identifiants de connexion du compte connecté. Le super administrateur peut changer son nom
 * d'utilisateur, son adresse e-mail (avec son mot de passe actuel) et son nom affiché ; les
 * identifiants des employés restent gérés depuis leur fiche.
 */
@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}

  async profile(user: AuthenticatedUser): Promise<AccountProfile> {
    const account = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        username: true,
        email: true,
        firstName: true,
        lastName: true,
        employee: { select: { id: true } },
      },
    });
    if (!account) throw new NotFoundException('Compte introuvable.');
    return {
      username: account.username,
      email: account.email,
      firstName: account.firstName ?? null,
      lastName: account.lastName ?? null,
      hasEmployee: Boolean(account.employee),
      canEdit: user.roles.includes(ADMIN_ROLE_CODE),
    };
  }

  async update(
    user: AuthenticatedUser,
    dto: UpdateAccountDto,
  ): Promise<AccountProfile> {
    if (!user.roles.includes(ADMIN_ROLE_CODE)) {
      throw new ForbiddenException(
        'Seul le super administrateur peut modifier ses identifiants ici ; ceux des employés se règlent depuis leur fiche.',
      );
    }
    const account = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        username: true,
        email: true,
        passwordHash: true,
        employee: { select: { id: true } },
      },
    });
    if (!account) throw new NotFoundException('Compte introuvable.');

    const username =
      dto.username === undefined ? undefined : normalizeUsername(dto.username);
    const email =
      dto.email === undefined ? undefined : dto.email.trim().toLowerCase();
    const usernameChanged =
      username !== undefined && username !== account.username;
    const emailChanged = email !== undefined && email !== account.email;

    // Identifiants de connexion : le mot de passe actuel confirme que c'est bien lui.
    if (usernameChanged || emailChanged) {
      if (
        !dto.currentPassword ||
        !(await argon2.verify(account.passwordHash, dto.currentPassword))
      ) {
        throw new BadRequestException('Le mot de passe actuel est incorrect');
      }
    }
    if (usernameChanged) {
      const taken = await this.prisma.user.findFirst({
        where: { username, id: { not: account.id } },
        select: { id: true },
      });
      if (taken) {
        throw new ConflictException('Ce nom d’utilisateur est déjà utilisé.');
      }
    }
    if (emailChanged) {
      const [takenByUser, takenByEmployee] = await Promise.all([
        this.prisma.user.findFirst({
          where: { email, id: { not: account.id } },
          select: { id: true },
        }),
        this.prisma.employee.findFirst({
          where: {
            email,
            ...(account.employee ? { id: { not: account.employee.id } } : {}),
          },
          select: { id: true },
        }),
      ]);
      if (takenByUser || takenByEmployee) {
        throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
      }
    }

    const firstName = optionalText(dto.firstName);
    const lastName = optionalText(dto.lastName);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: account.id },
        data: {
          ...(usernameChanged ? { username } : {}),
          ...(emailChanged ? { email } : {}),
          ...(firstName !== undefined ? { firstName } : {}),
          ...(lastName !== undefined ? { lastName } : {}),
        },
      });
      // Fiche employé liée : même adresse e-mail que le compte.
      if (emailChanged && account.employee) {
        await transaction.employee.update({
          where: { id: account.employee.id },
          data: { email },
        });
      }
    });
    return this.profile(user);
  }
}
