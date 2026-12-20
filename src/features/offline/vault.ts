/**
 * Coffre local du mode hors ligne (IndexedDB), un par personne et par appareil.
 *
 * Tout ce qui est conservé est chiffré. Une paire de clés est créée à l'activation : la clé publique suffit pour
 * ÉCRIRE (le back-office met la copie à jour sans demander le code), la clé privée, nécessaire pour LIRE, est
 * elle-même chiffrée par le code PIN. Le code n'est enregistré nulle part : s'il est oublié, la copie est illisible.
 */
import { OFFLINE_MAX_AGE_DAYS, type OfflineOperation, type OfflineSnapshot } from '@/modules/offline/domain/operations';

const DB_NAME = 'rsa-hors-ligne';
const ITERATIONS = 600_000;
const FREE_ATTEMPTS = 5;
const BLOCK_MS = 60_000;

interface Sealed { key: ArrayBuffer; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

interface Vault {
  userId: string;
  name: string;
  salt: Uint8Array<ArrayBuffer>;
  publicKey: CryptoKey;
  privateKey: { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
  snapshot: Sealed;
  /** Heure de l'appareil au moment de la copie. */
  snapshotAt: number;
  attempts: number;
  blockedUntil: number;
}

export type OutboxStatus = 'pending' | 'conflict' | 'applied' | 'dismissed';
interface OutboxRow {
  id: string;
  userId: string;
  status: OutboxStatus;
  performedAt: string;
  sealed: Sealed;
  reference: string | null;
  message: string | null;
  syncedAt: number | null;
}
export interface OutboxEntry extends Omit<OutboxRow, 'sealed'> { operation: OfflineOperation }

export interface VaultInfo { userId: string; name: string; snapshotAt: number; waiting: number }
/** Coffre ouvert : la clé de lecture ne vit qu'en mémoire, jusqu'au verrouillage ou à la fermeture de la page. */
export interface OpenVault { userId: string; name: string; privateKey: CryptoKey }

/* ---------- IndexedDB ---------- */

const result = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function withStore<T>(name: 'vaults' | 'outbox', mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('vaults', { keyPath: 'userId' });
    open.result.createObjectStore('outbox', { keyPath: 'id' }).createIndex('userId', 'userId');
  };
  const db = await result(open);
  try {
    const tx = db.transaction(name, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    done.catch(() => undefined); // L'échec est signalé par `run` ou par l'attente ci-dessous.
    const value = await run(tx.objectStore(name));
    await done; // L'écriture est réellement enregistrée avant de rendre la main.
    return value;
  } finally {
    db.close();
  }
}

const readVault = (userId: string) => withStore('vaults', 'readonly', (s) => result(s.get(userId) as IDBRequest<Vault | undefined>));
const rowsOf = (userId: string) => withStore('outbox', 'readonly', (s) => result(s.index('userId').getAll(userId) as IDBRequest<OutboxRow[]>));

/** Modifie un coffre dans une seule transaction : deux onglets ne s'écrasent pas. */
const patchVault = (userId: string, patch: (vault: Vault) => Partial<Vault>) => withStore('vaults', 'readwrite', async (store) => {
  const vault = await result(store.get(userId) as IDBRequest<Vault | undefined>);
  if (vault) await result(store.put({ ...vault, ...patch(vault) }));
});

/* ---------- Chiffrement ---------- */

const RSA = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));

async function pinKey(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(publicKey: CryptoKey, value: unknown): Promise<Sealed> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { key: await crypto.subtle.encrypt('RSA-OAEP', publicKey, await crypto.subtle.exportKey('raw', key)), iv, data };
}

async function unseal<T>(privateKey: CryptoKey, sealed: Sealed): Promise<T> {
  const raw = await crypto.subtle.decrypt('RSA-OAEP', privateKey, sealed.key);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, key, sealed.data))) as T;
}

/* ---------- Coffre ---------- */

/** Le chiffrement du navigateur n'existe que sur une adresse sécurisée (https ou localhost). */
export const offlineSupported = () => typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle && 'serviceWorker' in navigator;

/** Motif de refus d'un code trop facile, ou `null` s'il convient. */
export function weakPin(pin: string): string | null {
  if (!/^\d{6,12}$/.test(pin)) return 'Le code doit contenir de 6 à 12 chiffres.';
  if (/^(\d)\1+$/.test(pin) || '0123456789012'.includes(pin) || '9876543210987'.includes(pin)) return 'Ce code est trop facile à deviner.';
  return null;
}

export async function listVaults(): Promise<VaultInfo[]> {
  const vaults = await withStore('vaults', 'readonly', (s) => result(s.getAll() as IDBRequest<Vault[]>));
  return Promise.all(vaults.map(async (v) => ({
    userId: v.userId, name: v.name, snapshotAt: v.snapshotAt, waiting: (await rowsOf(v.userId)).filter((r) => r.status === 'pending').length,
  })));
}

export async function createVault(snapshot: OfflineSnapshot, pin: string): Promise<void> {
  const pair = await crypto.subtle.generateKey(RSA, true, ['encrypt', 'decrypt']);
  const salt = random(16);
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await pinKey(pin, salt), await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const vault: Vault = {
    userId: snapshot.user.id, name: snapshot.user.name, salt, publicKey: pair.publicKey, privateKey: { iv, data },
    snapshot: await seal(pair.publicKey, snapshot), snapshotAt: Date.now(), attempts: 0, blockedUntil: 0,
  };
  await withStore('vaults', 'readwrite', (s) => result(s.put(vault)));
}

export async function removeVault(userId: string): Promise<void> {
  const rows = await rowsOf(userId);
  await withStore('outbox', 'readwrite', async (s) => {
    for (const row of rows) await result(s.delete(row.id));
  });
  await withStore('vaults', 'readwrite', (s) => result(s.delete(userId)));
}

export class VaultError extends Error {}

/** Ouvre le coffre avec le code PIN. Au-delà de cinq erreurs, l'attente augmente à chaque nouvel échec. */
export async function openVault(userId: string, pin: string): Promise<OpenVault> {
  const vault = await readVault(userId);
  if (!vault) throw new VaultError('Aucune copie hors ligne sur cet appareil.');
  const wait = vault.blockedUntil - Date.now();
  if (wait > 0) throw new VaultError(`Trop d’essais. Réessayez dans ${Math.ceil(wait / 60_000)} min.`);
  // L'essai est compté avant la vérification : recharger la page ne permet pas d'en gagner.
  await patchVault(userId, (v) => {
    const attempts = v.attempts + 1;
    return { attempts, blockedUntil: attempts >= FREE_ATTEMPTS ? Date.now() + BLOCK_MS * 2 ** Math.min(attempts - FREE_ATTEMPTS, 8) : 0 };
  });
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: vault.privateKey.iv }, await pinKey(pin, vault.salt), vault.privateKey.data);
  } catch {
    throw new VaultError('Code incorrect.');
  }
  await patchVault(userId, () => ({ attempts: 0, blockedUntil: 0 }));
  return { userId, name: vault.name, privateKey: await crypto.subtle.importKey('pkcs8', pkcs8, RSA, false, ['decrypt']) };
}

export const snapshotExpired = (snapshotAt: number) => Date.now() - snapshotAt > OFFLINE_MAX_AGE_DAYS * 86_400_000;

export async function saveSnapshot(snapshot: OfflineSnapshot, requestedAt: number): Promise<void> {
  const vault = await readVault(snapshot.user.id);
  if (!vault) return;
  const sealed = await seal(vault.publicKey, snapshot);
  await patchVault(vault.userId, () => ({ snapshot: sealed, snapshotAt: requestedAt, name: snapshot.user.name }));
}

export async function readSnapshot(open: OpenVault): Promise<{ snapshot: OfflineSnapshot; at: number }> {
  const vault = await readVault(open.userId);
  if (!vault) throw new VaultError('La copie hors ligne a été retirée de cet appareil.');
  return { snapshot: await unseal<OfflineSnapshot>(open.privateKey, vault.snapshot), at: vault.snapshotAt };
}

/* ---------- Opérations en attente ---------- */

/** Enregistre une saisie. Elle est sur le disque quand la promesse aboutit. */
export async function addOperation(open: OpenVault, operation: OfflineOperation): Promise<void> {
  const vault = await readVault(open.userId);
  if (!vault) throw new VaultError('La copie hors ligne a été retirée de cet appareil.');
  const row: OutboxRow = {
    id: operation.id, userId: open.userId, status: 'pending', performedAt: operation.performedAt, sealed: await seal(vault.publicKey, operation),
    reference: null, message: null, syncedAt: null,
  };
  await withStore('outbox', 'readwrite', (s) => result(s.add(row)));
}

export async function listOperations(open: OpenVault): Promise<OutboxEntry[]> {
  const rows = await rowsOf(open.userId);
  const entries = await Promise.all(rows.map(async ({ sealed, ...row }) => ({ ...row, operation: await unseal<OfflineOperation>(open.privateKey, sealed) })));
  return entries.sort((a, b) => b.performedAt.localeCompare(a.performedAt));
}

export async function recordResults(results: { id: string; status: OutboxStatus | 'retry'; reference: string | null; message: string | null }[]): Promise<void> {
  await withStore('outbox', 'readwrite', async (store) => {
    for (const { id, status, reference, message } of results) {
      const row = await result(store.get(id) as IDBRequest<OutboxRow | undefined>);
      if (!row) continue;
      // `retry` : le serveur n'a rien enregistré, la saisie reste en attente avec l'explication.
      await result(store.put(status === 'retry' ? { ...row, message } : { ...row, status, reference, message, syncedAt: row.status === status ? row.syncedAt : Date.now() }));
    }
  });
}

/** Efface les saisies envoyées et traitées depuis plus de sept jours. */
export async function forgetOldOperations(userId: string): Promise<void> {
  const limit = Date.now() - OFFLINE_MAX_AGE_DAYS * 86_400_000;
  const old = (await rowsOf(userId)).filter((r) => (r.status === 'applied' || r.status === 'dismissed') && (r.syncedAt ?? 0) < limit);
  if (!old.length) return;
  await withStore('outbox', 'readwrite', async (s) => {
    for (const row of old) await result(s.delete(row.id));
  });
}
