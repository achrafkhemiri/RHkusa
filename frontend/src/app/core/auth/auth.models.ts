export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
  /** Noms des rôles (= postes) de l'utilisateur. */
  roleNames?: string[];
  /** Fiche employé active : sans elle (ex. super administrateur), pas de demande de congé ni d'attestation. */
  hasEmployee?: boolean;
  /** Vrai tant que le mot de passe par défaut n'a pas été changé. */
  mustChangePassword: boolean;
  /**
   * Périmètre de chaque permission dans l'organigramme (calculé par le serveur, qui l'applique
   * toujours) : l'interface s'en sert seulement pour masquer ce qui serait refusé.
   */
  access?: { byPermission: Record<string, { all: boolean }> };
}

/** Compte connecté, tel que l'affiche « Mon profil ». */
export interface AccountProfile {
  username: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  /** Le compte a une fiche employé : son nom affiché est celui de la fiche. */
  hasEmployee: boolean;
  /** Super administrateur : il règle lui-même ses identifiants et son nom. */
  canEdit: boolean;
}

export interface AccountUpdate {
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  /** Exigé pour changer le nom d'utilisateur ou l'adresse e-mail. */
  currentPassword?: string;
}

export interface AuthResponse {
  accessToken: string;
  user: AuthenticatedUser;
}

export interface LoginCredentials {
  /** Nom d'utilisateur ou adresse e-mail. */
  identifier: string;
  password: string;
}
