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
