import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemTools } from './tools';

/** Vrai chiffrement gpg, relu avec gpg comme lors d'une restauration. Ignoré si gpg n'est pas installé. */
// Sous Windows, le gpg livré avec Git ne comprend pas les chemins Windows : vérifié sous Linux (CI, image Docker).
const hasGpg = process.platform !== 'win32' && spawnSync('gpg', ['--version']).status === 0;
const hasTar = spawnSync('tar', ['--version']).status === 0;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rsa-backup-tools-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const decrypt = (file: string, passphrase: string) => {
  // Dossier gpg créé d'avance : absent, gpg déchiffre quand même mais termine en erreur (code 2).
  const home = path.join(dir, `home-${Math.random().toString(36).slice(2)}`);
  mkdirSync(home, { mode: 0o700 });
  const result = spawnSync('gpg', ['--batch', '--quiet', '--homedir', home, '--pinentry-mode', 'loopback', '--passphrase', passphrase, '--decrypt', file]);
  spawnSync('gpgconf', ['--homedir', home, '--kill', 'gpg-agent']);
  return result;
};

describe.skipIf(!hasTar)('sortie des commandes', () => {
  it('garde la sortie d’une commande terminée avant d’être lue', async () => {
    await mkdir(path.join(dir, 'rapide', 'media'), { recursive: true });
    await writeFile(path.join(dir, 'rapide', 'media', 'photo.webp'), 'image');
    const producer = systemTools.archive(path.join(dir, 'rapide'), 'media');
    await producer.done; // tar a fini : personne n'a encore lu sa sortie
    await new Promise((resolve) => setTimeout(resolve, 200));
    const chunks: Buffer[] = [];
    for await (const chunk of producer.stream) chunks.push(chunk as Buffer);
    const archive = Buffer.concat(chunks);
    expect(archive.length).toBeGreaterThan(512);
    expect(archive.includes(Buffer.from('photo.webp'))).toBe(true);
  });
});

describe.skipIf(!hasGpg)('chiffrement des sauvegardes (gpg)', () => {
  it('produit un fichier OpenPGP relisible avec la phrase, et seulement avec elle', async () => {
    const file = path.join(dir, 'base.dump.gpg');
    await systemTools.encrypt(Readable.from([Buffer.from('PGDMP contenu de la base')]), 'phrase de test très longue', file);
    const encrypted = await readFile(file);
    expect(encrypted.includes(Buffer.from('contenu de la base'))).toBe(false);
    const ok = decrypt(file, 'phrase de test très longue');
    expect(ok.status).toBe(0);
    expect(ok.stdout.toString()).toBe('PGDMP contenu de la base');
    expect(decrypt(file, 'mauvaise phrase de passe').status).not.toBe(0);
  });

  it.skipIf(!hasTar)('archive et chiffre le dossier des fichiers', async () => {
    await mkdir(path.join(dir, 'data', 'media', 'public'), { recursive: true });
    await writeFile(path.join(dir, 'data', 'media', 'public', 'photo.webp'), 'image');
    const producer = systemTools.archive(path.join(dir, 'data'), 'media');
    const file = path.join(dir, 'fichiers.tar.gpg');
    await Promise.all([systemTools.encrypt(producer.stream, 'phrase de test très longue', file), producer.done]);
    const tar = decrypt(file, 'phrase de test très longue');
    expect(tar.status).toBe(0);
    expect(tar.stdout.includes(Buffer.from('media/public/photo.webp'))).toBe(true);
  });

  it('détecte la version de gpg', async () => {
    expect((await systemTools.versions()).gpg).toMatch(/gpg/i);
  });
});
