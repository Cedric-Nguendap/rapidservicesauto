import { describe, expect, it } from 'vitest';
import { parseLocalDateTime, toLocalInput } from './time';

describe('heure de Libreville', () => {
  it('convertit une saisie locale en instant UTC et inversement', () => {
    expect(parseLocalDateTime('2026-12-11T08:30')!.toISOString()).toBe('2026-12-11T07:30:00.000Z');
    expect(parseLocalDateTime('2026-12-11')!.toISOString()).toBe('2026-12-10T23:00:00.000Z');
    expect(toLocalInput(new Date('2026-12-11T07:30:00Z'))).toBe('2026-12-11T08:30');
    expect(parseLocalDateTime('11/12/2026')).toBeNull();
  });
});
