import { describe, expect, it } from 'vitest';
import { ensureMake, ensureModel } from '@/modules/vehicles';
import { getDb } from '@/platform/db/client';
import { systemActor, type Actor } from '@/platform/rbac';
import {
  archiveAddress, archiveCustomerVehicle, getCustomer, listAddresses, listCustomers, listCustomerVehicles, saveAddress, saveCustomer, saveCustomerVehicle,
} from './index';

const root = systemActor('test');
const reader: Actor = { type: 'user', userId: null as unknown as string, name: 'Lecteur', isStaff: true, permissions: new Set(['customers.read']) };
const address = { label: 'Maison', recipientName: 'Client', phone: '+24177000002', city: 'Libreville', district: 'Louis', landmark: 'Face pharmacie', street: null, additionalInfo: null, isDefault: false };
const vehicle = { makeId: null, modelId: null, engineId: null, makeText: null, modelText: null, year: 2018, fuel: 'diesel' as const, registrationPlate: null, vin: null, nickname: null, mileage: null };

describe('clients', () => {
  it('crée un client de comptoir et le retrouve par téléphone ou immatriculation', async () => {
    const id = await saveCustomer(root, { id: null, type: 'individual', name: 'Comptoir Test', companyName: 'ignorée', taxId: null, tradeRegister: null, email: null, phone: '+24166123456', internalNotes: null, source: 'counter' });
    await expect(saveCustomer(reader, { id: null, type: 'individual', name: 'X', companyName: null, taxId: null, tradeRegister: null, email: null, phone: '+24166000000', internalNotes: null, source: 'counter' })).rejects.toThrow();
    await saveCustomerVehicle(id, null, { ...vehicle, makeText: 'Toyota', modelText: 'Corolla', registrationPlate: 'gr-123 ab' });
    expect((await listCustomers(reader, { q: '66 12 34' })).rows.map((r) => r.id)).toContain(id);
    expect((await listCustomers(reader, { q: 'GR123' })).rows.map((r) => r.id)).toContain(id);
    expect((await listCustomers(reader, { q: 'Comptoir Test' })).rows.find((r) => r.id === id)!.vehicles).toBe(1);
    const customer = await getCustomer(reader, id);
    expect(customer!.companyName).toBeNull();
    expect(customer!.vehicles[0]!.label).toBe('Toyota Corolla 2018');
  });

  it('professionnel : raison sociale obligatoire, contact facultatif, filtre par type', async () => {
    const base = { id: null, type: 'business' as const, taxId: 'NIF-001', tradeRegister: 'RCCM-LBV-01', email: null, internalNotes: null, source: 'counter' as const };
    await expect(saveCustomer(root, { ...base, name: 'Contact seul', companyName: null, phone: '+24166200001' })).rejects.toThrow(/Raison sociale/);
    const id = await saveCustomer(root, { ...base, name: null, companyName: 'Transports Okoumé Test', phone: '+24166200002' });
    expect(await getCustomer(reader, id)).toMatchObject({ name: 'Transports Okoumé Test', companyName: 'Transports Okoumé Test', taxId: 'NIF-001' });
    await saveCustomer(root, { ...base, id, name: 'Jean Mba', companyName: 'Transports Okoumé Test', phone: '+24166200002' });
    expect((await getCustomer(reader, id))!.name).toBe('Jean Mba');
    expect((await listCustomers(reader, { q: 'Okoumé Test', type: 'business' })).rows.map((r) => r.id)).toEqual([id]);
    expect((await listCustomers(reader, { q: 'Okoumé Test', type: 'individual' })).rows).toHaveLength(0);
    // Redevenu particulier : NIF, RCCM et raison sociale sont effacés.
    await saveCustomer(root, { ...base, id, type: 'individual', name: 'Jean Mba', companyName: 'Transports Okoumé Test', phone: '+24166200002' });
    expect(await getCustomer(reader, id)).toMatchObject({ companyName: null, taxId: null, tradeRegister: null });
  });

  it('gère l’adresse par défaut et exige un repère', async () => {
    const id = await saveCustomer(root, { id: null, type: 'individual', name: 'Adresses', companyName: null, taxId: null, tradeRegister: null, email: 'a@exemple.test', phone: null, internalNotes: null, source: 'web' });
    const first = await saveAddress(id, null, address);
    const second = await saveAddress(id, null, { ...address, label: 'Bureau', isDefault: true });
    expect((await listAddresses(id)).map((a) => [a.id, a.isDefault])).toEqual([[second, true], [first, false]]);
    await archiveAddress(id, second);
    expect((await listAddresses(id)).map((a) => [a.id, a.isDefault])).toEqual([[first, true]]);
    await expect(saveAddress(id, null, { ...address, district: null, landmark: null })).rejects.toThrow(/repère/);
    const other = await saveCustomer(root, { id: null, type: 'individual', name: 'Autre', companyName: null, taxId: null, tradeRegister: null, email: 'b@exemple.test', phone: null, internalNotes: null, source: 'web' });
    await expect(saveAddress(other, first, address)).rejects.toThrow(/introuvable/);
  });

  it('valide le véhicule : référentiel cohérent, VIN, immatriculation unique', async () => {
    const id = await saveCustomer(root, { id: null, type: 'individual', name: 'Véhicules', companyName: null, taxId: null, tradeRegister: null, email: 'v@exemple.test', phone: null, internalNotes: null, source: 'web' });
    const makeId = await ensureMake(getDb(), 'Marque client');
    const modelId = await ensureModel(getDb(), makeId, 'Modèle client');
    const otherMake = await ensureMake(getDb(), 'Autre marque client');
    await expect(saveCustomerVehicle(id, null, { ...vehicle, makeId: otherMake, modelId })).rejects.toThrow(/ne correspond pas/);
    await expect(saveCustomerVehicle(id, null, { ...vehicle, makeId, modelId, vin: 'ABC' })).rejects.toThrow(/VIN/);
    const v = await saveCustomerVehicle(id, null, { ...vehicle, makeId, modelId, vin: 'jtebh3fj10k123456', registrationPlate: 'AB 001 CD' });
    await expect(saveCustomerVehicle(id, null, { ...vehicle, makeId, modelId, registrationPlate: 'ab001cd' })).rejects.toThrow(/déjà enregistré/);
    const [listed] = await listCustomerVehicles(id);
    expect(listed!.selection).toEqual({ makeId, modelId, year: 2018, engineId: null });
    expect(listed!.vin).toBe('JTEBH3FJ10K123456');
    await archiveCustomerVehicle(id, v);
    await saveCustomerVehicle(id, null, { ...vehicle, makeId, modelId, registrationPlate: 'AB001CD' });
  });
});
