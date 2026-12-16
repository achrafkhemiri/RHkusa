export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
  /** Poste de la fiche employé active : ses droits sont inclus dans « permissions ». */
  position?: { id: string; title: string } | null;
}
