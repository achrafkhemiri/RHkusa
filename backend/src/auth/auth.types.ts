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
}
