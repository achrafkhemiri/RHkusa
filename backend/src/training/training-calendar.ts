import {
  CalendarAudience,
  CalendarEventType,
  CourseAudienceScope,
  CourseType,
  CourseVisibility,
} from '@prisma/client';

/** Types proposés à la création (les anciens restent lisibles). */
export const COURSE_TYPE_TEXT: Record<CourseType, string> = {
  ONSITE: 'En présentiel',
  ONLINE: 'En ligne',
  EXTERNAL: 'Externe',
  INTERNAL: 'Interne',
  YOUTUBE: 'Vidéo YouTube',
  PLAYLIST: 'Playlist YouTube',
};

/** Champs pratiques gardés selon le type : les autres sont effacés à l'enregistrement. */
export function detailsFor(type: CourseType): {
  provider: boolean;
  location: boolean;
  meetingLink: boolean;
  video: boolean;
} {
  switch (type) {
    case CourseType.ONSITE:
      return {
        provider: false,
        location: true,
        meetingLink: false,
        video: false,
      };
    case CourseType.ONLINE:
      return {
        provider: true,
        location: false,
        meetingLink: true,
        video: true,
      };
    case CourseType.EXTERNAL:
      return {
        provider: true,
        location: true,
        meetingLink: true,
        video: false,
      };
    case CourseType.INTERNAL:
      return {
        provider: true,
        location: true,
        meetingLink: true,
        video: false,
      };
    default:
      return {
        provider: false,
        location: false,
        meetingLink: false,
        video: true,
      };
  }
}

/** « 12/01/2027 » (dates stockées à minuit UTC). */
export function formatDay(date: Date): string {
  const iso = date.toISOString().slice(0, 10);
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

/** « 2 h 30 », « 45 min » ; null sans durée. */
export function durationLabel(
  hours: number | null | undefined,
  minutes: number | null | undefined,
): string | null {
  const h = hours ?? 0;
  const m = minutes ?? 0;
  if (!h && !m) return null;
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

/** « le 12/01/2027 à 09:30 ». */
export function whenLabel(date: Date, time: string | null | undefined): string {
  return `le ${formatDay(date)}${time ? ` à ${time}` : ''}`;
}

export interface RequiredCourse {
  title: string;
  courseType: CourseType;
  visibility: CourseVisibility;
  scheduledDate: Date | null;
  scheduledTime: string | null;
  location: string | null;
  meetingLink: string | null;
  instructorName: string | null;
  provider: string | null;
  durationHours: number | null;
  durationMinutes: number | null;
  audiences: {
    scope: CourseAudienceScope;
    companyId?: string | null;
    branchId?: string | null;
    departmentId: string | null;
    teamId: string | null;
    userId: string | null;
  }[];
}

/** Le cours à présence obligatoire doit-il être au calendrier ? */
export function needsCalendar(course: {
  attendanceRequired: boolean | null;
  isPublished: boolean;
  isArchived: boolean;
  scheduledDate: Date | null;
}): boolean {
  return (
    !!course.attendanceRequired &&
    course.isPublished &&
    !course.isArchived &&
    !!course.scheduledDate
  );
}

/** Détails pratiques, une ligne : lieu, lien, formateur, organisme, durée. */
function details(parts: [string, string | null | undefined][]): string | null {
  const text = parts
    .filter(([, value]) => !!value)
    .map(([label, value]) => `${label} : ${value}`)
    .join(' · ');
  return text || null;
}

/**
 * Événement du calendrier d'une formation à présence obligatoire : à sa date et son heure,
 * pour tout le personnel ou pour son public (départements, équipes, employés).
 * `employeeIds` : fiches employé des comptes visés un par un.
 */
export function courseEventData(course: RequiredCourse, employeeIds: string[]) {
  const date = course.scheduledDate as Date;
  const targeted = course.visibility === CourseVisibility.TARGETED;
  const targetIds = targeted
    ? [
        ...new Set([
          ...course.audiences.flatMap((audience) =>
            audience.scope === CourseAudienceScope.COMPANY && audience.companyId
              ? [audience.companyId]
              : audience.scope === CourseAudienceScope.BRANCH &&
                  audience.branchId
                ? [audience.branchId]
                : audience.scope === CourseAudienceScope.DEPARTMENT &&
                    audience.departmentId
                  ? [audience.departmentId]
                  : audience.scope === CourseAudienceScope.TEAM &&
                      audience.teamId
                    ? [audience.teamId]
                    : [],
          ),
          ...employeeIds,
        ]),
      ]
    : [];
  return {
    title: `Formation obligatoire : ${course.title}`,
    type: CalendarEventType.TRAINING,
    startDate: date,
    endDate: date,
    startTime: course.scheduledTime,
    description: details([
      ['Type', COURSE_TYPE_TEXT[course.courseType]],
      ['Lieu', course.location],
      ['Lien de réunion', course.meetingLink],
      ['Formateur', course.instructorName],
      ['Organisme', course.provider],
      ['Durée', durationLabel(course.durationHours, course.durationMinutes)],
    ]),
    audience: targeted ? CalendarAudience.GROUPS : CalendarAudience.ALL,
    targetIds,
  };
}

/** Notification d'une formation à présence obligatoire. */
export function requiredMessage(course: {
  title: string;
  scheduledDate: Date;
  scheduledTime: string | null;
}): string {
  return `Vous devez assister à la formation obligatoire « ${course.title} » ${whenLabel(
    course.scheduledDate,
    course.scheduledTime,
  )}. Elle a été ajoutée à votre calendrier.`;
}

/** Événement du calendrier d'une formation hors catalogue approuvée, pour l'employé. */
export function requestEventData(request: {
  title: string;
  employeeName: string;
  employeeId: string;
  preferredDate: Date;
  preferredTime: string | null;
  preferredPlace: string | null;
  provider: string | null;
}) {
  const place = request.preferredPlace;
  const isLink = !!place && /^https?:\/\//i.test(place);
  return {
    title: `Formation : ${request.title}`,
    type: CalendarEventType.TRAINING,
    startDate: request.preferredDate,
    endDate: request.preferredDate,
    startTime: request.preferredTime,
    description: details([
      ['Employé', request.employeeName],
      [isLink ? 'Lien de réunion' : 'Lieu', place],
      ['Organisme', request.provider],
    ]),
    audience: CalendarAudience.GROUPS,
    targetIds: [request.employeeId],
  };
}
