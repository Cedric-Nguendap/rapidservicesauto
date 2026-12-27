import { describe, expect, it } from 'vitest';
import { atLocal, backupHealth, dueDay, formatBytes, localDay, nextRun } from './schedule';

// 27 décembre 2026, heures de Libreville (UTC+1).
const at = (time: string, day = '2026-12-27') => atLocal(day, time);

describe('planification des sauvegardes (heure du Gabon)', () => {
  it('donne le jour de Libreville, pas celui du serveur', () => {
    expect(localDay(new Date('2026-12-27T23:30:00Z'))).toBe('2026-12-28'); // 00:30 à Libreville
    expect(localDay(new Date('2026-12-27T22:59:00Z'))).toBe('2026-12-27');
  });

  const scheduled = (status: 'running' | 'succeeded' | 'failed', finished: string | null) =>
    ({ trigger: 'scheduled' as const, status, startedAt: at('02:30'), finishedAt: finished ? at(finished) : null });
  const manual = (startedAt: string, status: 'running' | 'succeeded' | 'failed' = 'succeeded') =>
    ({ trigger: 'manual' as const, status, startedAt: at(startedAt), finishedAt: at(startedAt) });

  it('lance la sauvegarde une fois l’heure atteinte, une seule fois par jour', () => {
    expect(dueDay(at('02:29'), '02:30', [])).toBeNull();
    expect(dueDay(at('02:30'), '02:30', [])).toBe('2026-12-27');
    expect(dueDay(at('15:00'), '02:30', [])).toBe('2026-12-27'); // rattrapage après un arrêt du serveur
    expect(dueDay(at('02:35'), '02:30', [scheduled('succeeded', '02:33')])).toBeNull();
    expect(dueDay(at('02:35'), '02:30', [scheduled('running', null)])).toBeNull();
  });

  it('compte une sauvegarde manuelle faite après l’heure réglée comme celle du jour', () => {
    expect(dueDay(at('12:40'), '03:15', [manual('12:38')])).toBeNull();
    expect(dueDay(at('12:40'), '03:15', [manual('12:38', 'running')])).toBeNull();
    expect(dueDay(at('23:05'), '23:00', [manual('12:38')])).toBe('2026-12-27'); // faite avant l'heure : ne compte pas
    expect(dueDay(at('12:40'), '03:15', [manual('12:38', 'failed')])).toBe('2026-12-27');
  });

  it('refait un essai 30 minutes après un échec, trois fois par jour au plus', () => {
    const failed = scheduled('failed', '02:31');
    expect(dueDay(at('02:50'), '02:30', [failed])).toBeNull();
    expect(dueDay(at('03:01'), '02:30', [failed])).toBe('2026-12-27');
    expect(dueDay(at('09:00'), '02:30', [failed, failed, failed])).toBeNull();
  });

  it('ignore une heure mal formée', () => {
    expect(dueDay(at('12:00'), '25:00', [])).toBeNull();
  });

  it('annonce la prochaine sauvegarde', () => {
    expect(nextRun(at('01:00'), '02:30', [])).toEqual(at('02:30'));
    expect(nextRun(at('03:00'), '02:30', [scheduled('succeeded', '02:33')])).toEqual(at('02:30', '2026-12-28'));
    expect(nextRun(at('12:40'), '03:15', [manual('12:38')])).toEqual(at('03:15', '2026-12-28'));
    expect(nextRun(at('03:00'), '02:30', [])).toEqual(at('03:00')); // en retard : dans les prochaines minutes
  });

  it('résume l’état des sauvegardes', () => {
    const now = at('12:00');
    expect(backupHealth({ enabled: false, lastSuccess: null, lastStatus: null, now })).toBe('disabled');
    expect(backupHealth({ enabled: true, lastSuccess: null, lastStatus: null, now })).toBe('never');
    expect(backupHealth({ enabled: true, lastSuccess: at('02:31'), lastStatus: 'succeeded', now })).toBe('ok');
    expect(backupHealth({ enabled: true, lastSuccess: at('02:31', '2026-12-25'), lastStatus: 'succeeded', now })).toBe('late');
    expect(backupHealth({ enabled: true, lastSuccess: at('02:31'), lastStatus: 'failed', now })).toBe('failed');
  });

  it('formate les tailles', () => {
    expect(formatBytes(512)).toBe('512 o');
    expect(formatBytes(1536)).toMatch(/^1,5\sKo$/);
    expect(formatBytes(null)).toBe('—');
  });
});
