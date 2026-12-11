import { IMPORT_TYPES, importTemplate, type ImportType } from '@/modules/catalog';
import { getActor } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { spreadsheetHeaders } from '@/platform/spreadsheet';

export async function GET(request: Request) {
  if (!can(await getActor(), 'catalog.manage')) return new Response('Accès refusé', { status: 403 });
  const type = new URL(request.url).searchParams.get('type') as ImportType;
  if (!(type in IMPORT_TYPES)) return new Response('Type inconnu', { status: 400 });
  return new Response(new Uint8Array(await importTemplate(type)), { headers: spreadsheetHeaders(`modele-${type}`, 'xlsx') });
}
