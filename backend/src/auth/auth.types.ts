import type { UserAccess } from './data-scope';

export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  /** Noms affichables des rôles (le « poste » de l'employé). */
  roleNames?: string[];
  permissions: string[];
  /** Vrai si le compte a une fiche employé active (il peut demander congés et attestations). */
  hasEmployee?: boolean;
  /** Vrai tant que le mot de passe initial n'a pas été remplacé. */
  mustChangePassword: boolean;
  /**
   * Périmètre de chaque permission dans l'organigramme (rôles, responsabilités, accès
   * supplémentaires). Absent : comptes techniques et tests, la permission vaut partout.
   */
  access?: UserAccess;
}
