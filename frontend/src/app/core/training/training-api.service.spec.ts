import { catalogState, Course, CourseRequest, followUpOf, requestCost, tndLabel, trainingError } from './training-api.service';

function course(overrides: Partial<Course> = {}): Course {
  return {
    id: 'course-id',
    title: 'Angular avancé',
    courseType: 'YOUTUBE',
    isMandatory: false,
    isPublished: true,
    isArchived: false,
    visibility: 'PUBLIC',
    audiences: [],
    sessions: [],
    enrolledCount: 0,
    hasPendingRequest: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('catalogState', () => {
  const today = '2026-06-15';

  it('offers « S’inscrire » for an open self-enrollment course', () => {
    expect(catalogState(course({ selfEnrollment: true }), today)).toBe('self');
  });

  it('asks for a request when self-enrollment is off', () => {
    expect(catalogState(course({ selfEnrollment: false }), today)).toBe('request');
    expect(catalogState(course({ selfEnrollment: null }), today)).toBe('request');
  });

  it('shows the enrollment, then the pending request, before anything else', () => {
    expect(
      catalogState(course({ myEnrollment: { id: 'e', status: 'ENROLLED', watchedPercent: 10 } }), today),
    ).toBe('enrolled');
    expect(
      catalogState(course({ myEnrollment: { id: 'e', status: 'COMPLETED', watchedPercent: 90 } }), today),
    ).toBe('completed');
    expect(
      catalogState(
        course({ hasPendingRequest: true, myEnrollment: { id: 'e', status: 'CANCELLED', watchedPercent: 0 } }),
        today,
      ),
    ).toBe('pending');
  });

  it('respects the availability window (last day included) and the seats', () => {
    expect(catalogState(course({ selfEnrollment: true, availableFrom: '2026-07-01' }), today)).toBe('soon');
    expect(catalogState(course({ selfEnrollment: true, availableUntil: '2026-06-14' }), today)).toBe('closed');
    expect(catalogState(course({ selfEnrollment: true, availableUntil: '2026-06-15' }), today)).toBe('self');
    expect(catalogState(course({ selfEnrollment: true, seats: 5, seatsLeft: 0 }), today)).toBe('full');
  });
});

describe('trainingError', () => {
  it('translates the new backend messages', () => {
    const error = { status: 409, error: { message: 'This course has enrollments or requests; archive it instead' } };
    expect(trainingError(error, 'x')).toContain('archivez-la');
    expect(trainingError({ status: 400, error: { message: 'This course needs an approved request' } }, 'x')).toContain(
      'demande',
    );
  });
});

describe('training costs', () => {
  const request = (overrides: Partial<CourseRequest>): CourseRequest => ({
    id: 'r',
    status: 'APPROVED',
    isCustomRequest: true,
    createdAt: '2026-12-01T00:00:00Z',
    requester: { id: 'u', email: 'x' },
    ...overrides,
  });

  it('labels free and paid amounts', () => {
    expect(tndLabel(null)).toBe('Gratuite');
    expect(tndLabel(0)).toBe('Gratuite');
    expect(tndLabel(250)).toContain('250');
    expect(tndLabel(250)).toContain('TND');
  });

  it('shows the cost of an approved off-catalogue request only', () => {
    expect(requestCost(request({ isPaid: true, paidAmount: 120 }))).toContain('Payante');
    expect(requestCost(request({ isPaid: false }))).toBe('Gratuite');
    expect(requestCost(request({ isPaid: null }))).toBe('—');
    expect(requestCost(request({ status: 'PENDING', isPaid: true }))).toBe('—');
    expect(requestCost(request({ isCustomRequest: false, isPaid: true }))).toBe('—');
  });
});

describe('followUpOf', () => {
  const base: CourseRequest = {
    id: 'r', status: 'APPROVED', isCustomRequest: true, createdAt: '2026-12-01T00:00:00Z', requester: { id: 'u', email: 'x' },
  };

  it('defaults an approved off-catalogue training to « En cours »', () => {
    expect(followUpOf(base)).toBe('IN_PROGRESS');
    expect(followUpOf({ ...base, followUpStatus: 'COMPLETED' })).toBe('COMPLETED');
  });

  it('has no follow-up before approval or for catalogue requests', () => {
    expect(followUpOf({ ...base, status: 'PENDING' })).toBeNull();
    expect(followUpOf({ ...base, isCustomRequest: false })).toBeNull();
  });
});
