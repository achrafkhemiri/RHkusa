import { toAuthenticatedUser, UserWithAccess } from './user-access';

type AccessUser = Pick<UserWithAccess, 'id' | 'email' | 'roles' | 'employee'>;

const permission = (code: string) => ({
  permission: {
    id: `${code}-id`,
    code,
    description: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  },
});

function buildUser(
  positionTitle: string,
  positionPermissions: string[],
  status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE',
): AccessUser {
  return {
    id: 'user-1',
    email: 'employe@example.test',
    roles: [
      {
        role: {
          code: 'EMPLOYEE',
          permissions: [permission('leave.request'), permission('leave.read')],
        },
      },
    ] as unknown as AccessUser['roles'],
    employee: {
      status,
      position: {
        id: `${positionTitle}-id`,
        title: positionTitle,
        permissions: positionPermissions.map((code) => ({
          permission: { code },
        })),
      },
    },
  };
}

describe('toAuthenticatedUser', () => {
  it('ajoute les droits du poste à ceux du rôle, sans doublon', () => {
    const user = toAuthenticatedUser(
      buildUser('Directeur technique', ['leave.manage', 'leave.read']),
    );

    expect(user.roles).toEqual(['EMPLOYEE']);
    expect(user.permissions.sort()).toEqual([
      'leave.manage',
      'leave.read',
      'leave.request',
    ]);
    expect(user.position).toEqual({
      id: 'Directeur technique-id',
      title: 'Directeur technique',
    });
  });

  it('sépare deux employés du même rôle selon leur poste', () => {
    const director = toAuthenticatedUser(
      buildUser('Directeur technique', ['leave.manage', 'employee.read']),
    );
    const developer = toAuthenticatedUser(buildUser('Développeur', []));

    expect(director.permissions).toContain('leave.manage');
    expect(developer.permissions).not.toContain('leave.manage');
    expect(developer.permissions.sort()).toEqual([
      'leave.read',
      'leave.request',
    ]);
  });

  it("ignore les droits du poste d'un employé inactif", () => {
    const user = toAuthenticatedUser(
      buildUser('Directeur technique', ['leave.manage'], 'INACTIVE'),
    );

    expect(user.permissions).not.toContain('leave.manage');
    expect(user.position).toBeNull();
  });

  it('fonctionne pour un utilisateur sans fiche employé', () => {
    const user = toAuthenticatedUser({
      ...buildUser('Développeur', []),
      employee: null,
    });

    expect(user.position).toBeNull();
    expect(user.permissions.sort()).toEqual(['leave.read', 'leave.request']);
  });
});
