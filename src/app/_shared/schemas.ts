import { z } from 'zod';
import { f } from '@/platform/validation';

export const addressSchema = z.object({
  id: f.optId(), label: f.optText(60), recipientName: f.text(120), phone: f.phone(), city: f.text(80), district: f.optText(120),
  landmark: f.optText(200), street: f.optText(200), additionalInfo: f.optText(500), isDefault: f.bool(), deliveryZoneId: f.optId(),
});

export const vehicleSchema = z.object({
  id: f.optId(), makeId: f.optId(), modelId: f.optId(), engineId: f.optId(), makeText: f.optText(60), modelText: f.optText(60),
  year: f.optInt(1950, 2100), fuel: z.enum(['petrol', 'diesel', 'hybrid', 'electric', 'lpg', 'other']).optional().transform((v) => v ?? null),
  registrationPlate: f.optText(20), vin: f.optText(20), nickname: f.optText(60), mileage: f.optInt(0, 3_000_000),
});
