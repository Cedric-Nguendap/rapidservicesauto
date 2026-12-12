import { getActor } from '@/modules/identity/session';
import { exportReport, isReportCode } from '@/modules/reporting';
import { toAppError } from '@/platform/errors';
import { spreadsheetHeaders } from '@/platform/spreadsheet';
import { parseLocalDateTime } from '@/platform/time';

const day = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseLocalDateTime(`${value}T00:00`) : null);

/** Export Excel/CSV d'un rapport : /api/admin/rapports/commandes?du=2026-12-01&au=2026-12-31&format=xlsx (dates incluses). */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const search = new URL(request.url).searchParams;
  const format = search.get('format') === 'csv' ? 'csv' : 'xlsx';
  const from = day(search.get('du'));
  const until = day(search.get('au'));
  if (!isReportCode(code) || !from || !until) return new Response('Paramètres invalides.', { status: 400 });
  try {
    const file = await exportReport(await getActor(), code, { from, to: new Date(until.getTime() + 86_400_000) }, format);
    return new Response(new Uint8Array(file), { headers: spreadsheetHeaders(`${code}-${search.get('du')}-au-${search.get('au')}`, format) });
  } catch (error) {
    const appError = toAppError(error);
    return new Response(appError.message, { status: appError.httpStatus });
  }
}
