import {
  CourseAudienceScope,
  CourseType,
  CourseVisibility,
} from '@prisma/client';
import {
  courseEventData,
  detailsFor,
  durationLabel,
  needsCalendar,
} from './training-calendar';

describe('training-calendar', () => {
  const course = {
    title: 'Sécurité incendie',
    courseType: CourseType.EXTERNAL,
    visibility: CourseVisibility.TARGETED,
    scheduledDate: new Date('2027-01-12T00:00:00.000Z'),
    scheduledTime: null,
    location: null,
    meetingLink: 'https://exemple.test/reunion',
    instructorName: null,
    provider: 'Organisme fictif',
    durationHours: null,
    durationMinutes: 45,
    audiences: [
      {
        scope: CourseAudienceScope.DEPARTMENT,
        departmentId: 'dept-1',
        teamId: null,
        userId: null,
      },
      {
        scope: CourseAudienceScope.TEAM,
        departmentId: null,
        teamId: 'team-1',
        userId: null,
      },
      {
        scope: CourseAudienceScope.USER,
        departmentId: null,
        teamId: null,
        userId: 'user-1',
      },
    ],
  };

  it('targets the departments, teams and employees of a targeted course', () => {
    const event = courseEventData(course, ['employee-1']);
    expect(event).toMatchObject({
      audience: 'GROUPS',
      targetIds: ['dept-1', 'team-1', 'employee-1'],
      startTime: null,
      description:
        'Type : Externe · Lien de réunion : https://exemple.test/reunion · Organisme : Organisme fictif · Durée : 45 min',
    });
  });

  it('is only in the calendar when required, published, not archived and dated', () => {
    const base = {
      attendanceRequired: true,
      isPublished: true,
      isArchived: false,
      scheduledDate: course.scheduledDate,
    };
    expect(needsCalendar(base)).toBe(true);
    expect(needsCalendar({ ...base, attendanceRequired: null })).toBe(false);
    expect(needsCalendar({ ...base, isPublished: false })).toBe(false);
    expect(needsCalendar({ ...base, isArchived: true })).toBe(false);
    expect(needsCalendar({ ...base, scheduledDate: null })).toBe(false);
  });

  it('keeps the practical fields of each type and formats durations', () => {
    expect(detailsFor(CourseType.ONSITE)).toEqual({
      provider: false,
      location: true,
      meetingLink: false,
      video: false,
    });
    expect(detailsFor(CourseType.ONLINE).location).toBe(false);
    expect(detailsFor(CourseType.ONLINE).video).toBe(true);
    expect(durationLabel(2, 5)).toBe('2 h 05');
    expect(durationLabel(3, null)).toBe('3 h');
    expect(durationLabel(null, null)).toBeNull();
  });
});
