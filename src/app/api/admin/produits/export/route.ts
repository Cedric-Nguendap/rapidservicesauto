import { exportProducts } from '@/modules/catalog';
import { getActor } from '@/modules/identity/session';
import { toAppError } from '@/platform/errors';
import { spreadsheetHeaders } from '@/platform/spreadsheet';

export async function GET(request: Request) {
  const format = new URL(request.url).searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
  try {
    const file = await exportProducts(await getActor(), format);
    return new Response(new Uint8Array(file), { headers: spreadsheetHeaders(`produits-${new Date().toISOString().slice(0, 10)}`, format) });
  } catch (error) {
    const appError = toAppError(error);
    return new Response(appError.message, { status: appError.httpStatus });
  }
}
