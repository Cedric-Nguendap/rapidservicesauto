import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { listEngines, listModels, listYears } from '@/modules/vehicles';

const uuid = z.uuid();
const json = (data: unknown) => NextResponse.json(data, { headers: { 'Cache-Control': 'public, max-age=300' } });

/** Listes du sélecteur de véhicule : modèles d'une marque, années d'un modèle, motorisations d'une année. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const make = params.get('marque');
  const model = params.get('modele');
  const year = Number(params.get('annee'));
  if (make && uuid.safeParse(make).success) return json((await listModels(make)).map((m) => ({ value: m.id, label: m.name })));
  if (model && uuid.safeParse(model).success) {
    if (Number.isInteger(year) && year >= 1950 && year <= 2100) return json((await listEngines(model, year)).map((e) => ({ value: e.id, label: e.name })));
    if (!params.has('annee')) return json(await listYears(model));
  }
  return NextResponse.json({ error: 'Paramètres invalides' }, { status: 400 });
}
