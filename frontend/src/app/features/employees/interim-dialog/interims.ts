import { EmployeeInterim, EmployeeRecord } from '../../../core/employees/employees-api.service';

/** L'employé tel qu'il apparaît dans la liste de binômes d'un collègue. */
export function asInterim(employee: EmployeeRecord): EmployeeInterim {
  return {
    id: employee.id,
    employeeNumber: employee.employeeNumber,
    firstName: employee.firstName,
    lastName: employee.lastName,
    status: employee.status,
  };
}

const byName = (a: EmployeeInterim, b: EmployeeInterim) =>
  `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'fr');

/**
 * Applique les binômes enregistrés pour un employé à la liste chargée : la relation étant
 * réciproque, chaque collègue choisi a l'employé dans ses binômes, et ceux qui ne le sont plus
 * le perdent.
 */
export function applyInterims(
  employees: EmployeeRecord[],
  employee: EmployeeRecord,
  interims: EmployeeInterim[],
): EmployeeRecord[] {
  const chosen = new Set(interims.map((item) => item.id));
  const self = asInterim(employee);
  return employees.map((item) => {
    if (item.id === employee.id) return { ...item, interims };
    const others = (item.interims ?? []).filter((partner) => partner.id !== employee.id);
    const hadIt = others.length !== (item.interims ?? []).length;
    if (chosen.has(item.id)) return { ...item, interims: [...others, self].sort(byName) };
    return hadIt ? { ...item, interims: others } : item;
  });
}
