export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
  /** Poste de l'employé lié : ses droits s'ajoutent à ceux des rôles. */
  position?: { id: string; title: string } | null;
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
