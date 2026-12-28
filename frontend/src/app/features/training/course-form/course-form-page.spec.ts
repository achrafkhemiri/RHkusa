import {
  audienceLists,
  audienceRowsFor,
  courseDetails,
  modernType,
  supportVideo,
} from './course-form-page.component';
import { TrainingOptions } from '../../../core/training/training-api.service';
import {
  courseTypesOf,
  durationText,
  hasVideo,
  slotText,
} from '../../../core/training/training-api.service';

describe('formulaire de cours : ciblage hiérarchique', () => {
  const options: TrainingOptions = {
    users: [],
    companies: [{ id: 'c1', name: 'Société fictive' }],
    branches: [{ id: 'b1', name: 'Agence fictive', companyId: 'c1' }],
    departments: [{ id: 'd1', name: 'Développement', branchId: 'b1' }],
    teams: [{ id: 't1', name: 'Front-End', departmentId: 'd1' }],
    people: [
      {
        id: 'u1',
        employeeNumber: 'EMP-1',
        name: 'Demo Employe',
        group: 'Front-End',
        branchId: null,
        departmentId: null,
        teamId: 't1',
      },
    ],
    categories: [],
  };

  it('donne à l’arbre les mêmes listes que pour les événements du calendrier', () => {
    const lists = audienceLists(options);
    expect(lists.companies).toEqual(options.companies!);
    expect(lists.branches).toEqual(options.branches!);
    expect(lists.departments[0].branchId).toBe('b1');
    expect(lists.employees).toEqual(options.people!);
  });

  it('transforme les éléments cochés en public du cours, en gardant les cibles hors de l’arbre', () => {
    const rows = audienceRowsFor(
      ['c1', 'b1', 't1', 'u1', 'u1', 'hors-arbre', 'inconnu'],
      options,
      new Map([['hors-arbre', 'DEPARTMENT']]),
    );
    const none = {
      companyId: null,
      branchId: null,
      departmentId: null,
      teamId: null,
      userId: null,
    };
    expect(rows).toEqual([
      { ...none, scope: 'COMPANY', companyId: 'c1' },
      { ...none, scope: 'BRANCH', branchId: 'b1' },
      { ...none, scope: 'TEAM', teamId: 't1' },
      { ...none, scope: 'USER', userId: 'u1' },
      {
        scope: 'DEPARTMENT',
        companyId: null,
        branchId: null,
        departmentId: 'hors-arbre',
        teamId: null,
        userId: null,
      },
    ]);
  });
});

describe('formulaire de cours : types et détails', () => {
  it('demande les champs pratiques selon le type', () => {
    expect(courseDetails('ONSITE')).toEqual({
      provider: false,
      location: true,
      meetingLink: false,
      video: false,
    });
    expect(courseDetails('ONLINE')).toEqual({
      provider: true,
      location: false,
      meetingLink: true,
      video: true,
    });
    expect(courseDetails('EXTERNAL')).toEqual({
      provider: true,
      location: true,
      meetingLink: true,
      video: false,
    });
  });

  it('reconnaît une vidéo ou une playlist YouTube dans le lien du support, et rien d’autre', () => {
    expect(supportVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      videoId: 'dQw4w9WgXcQ',
      playlistId: null,
    });
    expect(supportVideo('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      videoId: 'dQw4w9WgXcQ',
      playlistId: null,
    });
    expect(supportVideo('https://www.youtube.com/playlist?list=PL1234567890abc')).toEqual({
      videoId: null,
      playlistId: 'PL1234567890abc',
    });
    expect(supportVideo('https://exemple.test/support?v=dQw4w9WgXcQ')).toEqual({
      videoId: null,
      playlistId: null,
    });
    expect(supportVideo('')).toEqual({ videoId: null, playlistId: null });
  });

  it('ouvre un ancien cours avec l’un des trois types proposés', () => {
    const legacy = { location: null, meetingLink: null, provider: null };
    expect(modernType({ ...legacy, courseType: 'YOUTUBE' })).toBe('ONLINE');
    expect(modernType({ ...legacy, courseType: 'PLAYLIST' })).toBe('ONLINE');
    expect(modernType({ ...legacy, courseType: 'INTERNAL', location: 'Salle A' })).toBe('ONSITE');
    expect(
      modernType({ ...legacy, courseType: 'INTERNAL', meetingLink: 'https://exemple.test' }),
    ).toBe('ONLINE');
    expect(modernType({ ...legacy, courseType: 'EXTERNAL' })).toBe('EXTERNAL');
  });

  it('formate la date, l’heure et la durée, et repère les cours en vidéo', () => {
    expect(slotText('2027-01-12T00:00:00.000Z', '09:30')).toBe('12/01/2027 à 09:30');
    expect(slotText('2027-01-12', null)).toBe('12/01/2027');
    expect(slotText(null, '09:30')).toBe('');
    expect(durationText(2, 30)).toBe('2 h 30');
    expect(durationText(0, 45)).toBe('45 min');
    expect(durationText(null, null)).toBe('');
    expect(hasVideo({ courseType: 'ONLINE', youtubeVideoId: 'dQw4w9WgXcQ' })).toBeTrue();
    expect(hasVideo({ courseType: 'ONSITE' })).toBeFalse();
    expect(courseTypesOf([{ courseType: 'YOUTUBE' }])).toEqual([
      'ONSITE',
      'ONLINE',
      'EXTERNAL',
      'YOUTUBE',
    ]);
  });
});
