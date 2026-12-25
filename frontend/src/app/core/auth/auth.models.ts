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

export interface AuthResponse {
  accessToken: string;
  user: AuthenticatedUser;
}

export interface LoginCredentials {
  /** Nom d'utilisateur ou adresse e-mail. */
  identifier: string;
  password: string;
}
