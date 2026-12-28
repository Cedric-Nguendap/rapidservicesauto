import { describe, expect, it } from 'vitest';
import { backupDate, companionFilesArchive, databaseBackups, dockerHost, msysPath, parseRestoreArgs, restoreDatabaseNames } from './restore';

describe('options de la restauration', () => {
  it('lit le fichier, les options et ignore le séparateur de pnpm', () => {
    expect(parseRestoreArgs(['--', 'copie.dump.gpg', '--oui'])).toMatchObject({ file: 'copie.dump.gpg', latest: false, files: 'auto', yes: true, dropPrevious: false });
    expect(parseRestoreArgs(['--derniere', '--sans-fichiers', '--supprimer-ancienne'])).toMatchObject({ file: null, latest: true, files: 'none', dropPrevious: true });
    expect(parseRestoreArgs(['a.dump.gpg', '--fichiers', 'b.tar.gpg']).files).toBe('b.tar.gpg');
    expect(parseRestoreArgs([]).help).toBe(false);
  });

  it('refuse les options ambiguës ou inconnues', () => {
    expect(() => parseRestoreArgs(['a.dump.gpg', '--derniere'])).toThrow(/OU --derniere/);
    expect(() => parseRestoreArgs(['a', 'b'])).toThrow(/Un seul fichier/);
    expect(() => parseRestoreArgs(['--fichiers'])).toThrow(/--fichiers attend/);
    expect(() => parseRestoreArgs(['--force'])).toThrow(/Option inconnue/);
  });
});

describe('fichiers de sauvegarde', () => {
  const base = 'production-base-20261228T013000Z.dump.gpg';

  it('retrouve l’archive des fichiers et la date de la même sauvegarde', () => {
    expect(companionFilesArchive(base)).toBe('production-fichiers-20261228T013000Z.tar.gpg');
    expect(companionFilesArchive('autre.dump')).toBeNull();
    expect(backupDate(base)).toEqual(new Date('2026-12-28T01:30:00Z'));
  });

  it('classe les copies de la base de la plus récente à la plus ancienne', () => {
    expect(databaseBackups([
      'production-base-20261226T013000Z.dump.gpg', 'production-fichiers-20261228T013000Z.tar.gpg', base, 'production-base-20261227T013000Z.dump.gpg',
    ])).toEqual([base, 'production-base-20261227T013000Z.dump.gpg', 'production-base-20261226T013000Z.dump.gpg']);
  });
});

describe('noms et chemins', () => {
  it('nomme la base de travail et l’ancienne base dans la limite de PostgreSQL', () => {
    expect(restoreDatabaseNames('rsa', new Date('2026-12-28T14:05:09.123Z'))).toEqual({ staging: 'rsa_restauration', previous: 'rsa_avant_20261228_140509' });
    const long = restoreDatabaseNames('x'.repeat(63), new Date());
    expect(long.staging.length).toBe(63);
    expect(long.previous.length).toBe(63);
  });

  it('adapte l’hôte pour Docker et les chemins pour le gpg de Git', () => {
    expect(dockerHost('localhost')).toBe('host.docker.internal');
    expect(dockerHost('postgres')).toBe('postgres');
    expect(msysPath('C:\\Users\\HP\\Temp\\x')).toBe('/c/Users/HP/Temp/x');
    expect(msysPath('/tmp/x')).toBe('/tmp/x');
  });
});
