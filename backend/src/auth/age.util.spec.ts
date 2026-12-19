import {
  ageBandFor,
  calculateAge,
  defaultVisibilityForDateOfBirth,
  parseIsoDate,
} from './age.util';

describe('age utilities', () => {
  it('parses strict ISO dates and rejects invalid calendar dates', () => {
    expect(parseIsoDate('2012-05-20')?.toISOString()).toBe(
      '2012-05-20T00:00:00.000Z',
    );
    expect(parseIsoDate('2012-02-30')).toBeNull();
    expect(parseIsoDate('20/05/2012')).toBeNull();
  });

  it('calculates complete years and handles birthdays today', () => {
    const today = new Date('2026-12-16T00:00:00.000Z');
    expect(calculateAge(new Date('2013-12-16T00:00:00.000Z'), today)).toBe(13);
    expect(calculateAge(new Date('2013-12-17T00:00:00.000Z'), today)).toBe(12);
    expect(calculateAge(new Date('2008-12-17T00:00:00.000Z'), today)).toBe(17);
    expect(calculateAge(new Date('2008-12-16T00:00:00.000Z'), today)).toBe(18);
  });

  it('maps younger teens to 13-17 and adults to 18+', () => {
    const today = new Date('2026-12-16T00:00:00.000Z');
    expect(ageBandFor(new Date('2013-01-01T00:00:00.000Z'), today)).toBe(
      '13-17',
    );
    expect(ageBandFor(new Date('2008-12-16T00:00:00.000Z'), today)).toBe('18+');
  });

  it('defaults younger teens and missing dates to connections visibility', () => {
    const today = new Date('2026-12-19T00:00:00.000Z');
    expect(defaultVisibilityForDateOfBirth('2012-05-01', today)).toBe(
      'connections',
    );
    expect(defaultVisibilityForDateOfBirth('1990-05-01', today)).toBe('public');
    expect(defaultVisibilityForDateOfBirth(null, today)).toBe('connections');
    expect(defaultVisibilityForDateOfBirth('not-a-date', today)).toBe(
      'connections',
    );
  });
});
