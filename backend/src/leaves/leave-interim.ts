/**
 * Intérimaire (binôme) : le collègue désigné sur la fiche d'un employé pour le remplacer.
 * À l'approbation d'un congé, il reçoit la période du congé et les jours ouvrés à couvrir.
 */

const longDate = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** « lundi 4 janvier 2027 » (les dates de congé sont à minuit UTC). */
export function formatLongDate(date: Date): string {
  return longDate.format(date);
}

/** « du lundi 4 janvier 2027 au vendredi 8 janvier 2027 », ou « le lundi 4 janvier 2027 ». */
export function formatPeriod(startDate: Date, endDate: Date): string {
  return startDate.getTime() === endDate.getTime()
    ? `le ${formatLongDate(startDate)}`
    : `du ${formatLongDate(startDate)} au ${formatLongDate(endDate)}`;
}

/** « Ali », « Ali et Bea », « Ali, Bea et Chloé ». */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}

export interface InterimLeave {
  absentName: string;
  leaveTypeName: string;
  startDate: Date;
  endDate: Date;
  /** Jours travaillés de l'employé absent pendant son congé (horaire et jours fériés). */
  workingDates: Date[];
  /** Autres binômes qui couvrent aussi ce congé. */
  coInterims?: string[];
}

/** Notification envoyée à l'intérimaire quand le congé de son binôme est approuvé. */
export function interimAssignedNotice(leave: InterimLeave): {
  title: string;
  message: string;
} {
  const days = leave.workingDates;
  const count = days.length;
  const cover =
    count === 0
      ? 'Aucun jour ouvré n’est à couvrir sur cette période.'
      : `Vous assurez son remplacement${leave.coInterims?.length ? ` avec ${joinNames(leave.coInterims)}` : ''} ${formatPeriod(days[0], days[count - 1])} (${count} jour${count > 1 ? 's' : ''} ouvré${count > 1 ? 's' : ''}).`;
  return {
    title: `Remplacement à assurer : ${leave.absentName}`,
    message: `${leave.absentName} sera en congé (${leave.leaveTypeName}) ${formatPeriod(leave.startDate, leave.endDate)}. ${cover}`,
  };
}

/** Notification envoyée à l'intérimaire quand ce congé approuvé est annulé. */
export function interimCancelledNotice(leave: {
  absentName: string;
  leaveTypeName: string;
  startDate: Date;
  endDate: Date;
}): { title: string; message: string } {
  return {
    title: `Remplacement annulé : ${leave.absentName}`,
    message: `${leave.absentName} a annulé son congé (${leave.leaveTypeName}) ${formatPeriod(leave.startDate, leave.endDate)} : vous n’avez plus à assurer ce remplacement.`,
  };
}
