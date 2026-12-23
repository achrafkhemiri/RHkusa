import { catalogState, Course, trainingError } from './training-api.service';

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
