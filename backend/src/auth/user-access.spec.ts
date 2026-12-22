import { toAuthenticatedUser, UserWithAccess } from './user-access';

type AccessUser = Pick<
  UserWithAccess,
  'id' | 'email' | 'roles' | 'mustChangePassword'
>;

const permission = (code: string) => ({ permission: { code } });

function userWithRole(
  roleName: string,
  codes: string[],
  mustChangePassword = false,
): AccessUser {
  return {
    id: 'user-1',
    email: 'employe@example.test',
    mustChangePassword,
    roles: [
      {
        role: {
          code: roleName.toUpperCase().replace(/\s+/g, '_'),
          name: roleName,
          permissions: codes.map(permission),
        },
      },
    ] as unknown as AccessUser['roles'],
  };
}

describe('toAuthenticatedUser', () => {
  it('donne à chaque employé les droits de son poste (son rôle)', () => {
    const director = toAuthenticatedUser(
      userWithRole('Directeur technique', ['leave.manage', 'employee.read']),
    );
    const developer = toAuthenticatedUser(
      userWithRole('Développeur', ['leave.request', 'leave.read']),
    );

    expect(director.permissions.sort()).toEqual([
      'employee.read',
      'leave.manage',
    ]);
    expect(director.roleNames).toEqual(['Directeur technique']);
    expect(developer.permissions).not.toContain('leave.manage');
  });

  it('un employé actif peut toujours demander un congé, même avec un rôle sans permission', () => {
    const lead = toAuthenticatedUser({
      ...userWithRole('Chef d’équipe', []),
      employee: { status: 'ACTIVE' },
    });
    expect(lead.permissions.sort()).toEqual([
      'certificate.request',
      'leave.read',
      'leave.request',
      'notification.read',
      'project.self',
    ]);
    expect(lead.permissions).not.toContain('leave.manage');
  });

  it('pas de libre-service sans fiche employé active', () => {
    const noEmployee = toAuthenticatedUser(userWithRole('Externe', []));
    const former = toAuthenticatedUser({
      ...userWithRole('Externe', []),
      employee: { status: 'INACTIVE' },
    });
    expect(noEmployee.permissions).toEqual([]);
    expect(former.permissions).toEqual([]);
    expect(noEmployee.hasEmployee).toBe(false);
    expect(former.hasEmployee).toBe(false);
  });

  it('transmet l’obligation de changer le mot de passe initial', () => {
    expect(
      toAuthenticatedUser(userWithRole('Développeur', [], true))
        .mustChangePassword,
    ).toBe(true);
    expect(
      toAuthenticatedUser(userWithRole('Développeur', [])).mustChangePassword,
    ).toBe(false);
  });

  it('cumule les droits de plusieurs rôles sans doublon', () => {
    const user = userWithRole('A', ['leave.read']);
    user.roles.push(...userWithRole('B', ['leave.read', 'payroll.read']).roles);

    expect(toAuthenticatedUser(user).permissions.sort()).toEqual([
      'leave.read',
      'payroll.read',
    ]);
  });
});
