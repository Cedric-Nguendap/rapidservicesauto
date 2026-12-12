import 'server-only';
import ExcelJS from 'exceljs';
import { AppError } from '@/platform/errors';

export type Row = Record<string, string>;
const MAX_ROWS = 20_000;

/** En-tête insensible à la casse, aux accents et à la ponctuation : « Prix promo » → prix_promo. */
export const headerKey = (header: string) =>
  header.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.slice(0, clean.indexOf('\n') === -1 ? undefined : clean.indexOf('\n'));
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!;
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

/** Lit la première feuille d'un fichier .xlsx ou .csv. */
export async function readSpreadsheet(file: File): Promise<Row[]> {
  if (file.size > 10 * 1024 * 1024) throw new AppError('VALIDATION_FAILED', 'Fichier trop lourd (10 Mo maximum).');
  let table: string[][];
  if (/\.csv$/i.test(file.name)) {
    const bytes = await file.arrayBuffer();
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    // Excel enregistre souvent les CSV français en Windows-1252.
    table = parseCsv(utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8);
  } else if (/\.xlsx$/i.test(file.name)) {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(await file.arrayBuffer());
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Fichier Excel illisible.');
    }
    table = [];
    workbook.worksheets[0]?.eachRow({ includeEmpty: true }, (row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => { values[column - 1] = cell.text?.toString() ?? ''; });
      table.push(Array.from(values, (v) => v ?? ''));
    });
  } else throw new AppError('VALIDATION_FAILED', 'Format accepté : .xlsx ou .csv.');

  const headers = (table.shift() ?? []).map(headerKey);
  if (!headers.some(Boolean)) throw new AppError('VALIDATION_FAILED', 'La première ligne doit contenir les titres des colonnes.');
  if (table.length > MAX_ROWS) throw new AppError('VALIDATION_FAILED', `${MAX_ROWS} lignes maximum par fichier.`);
  return table.map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
}

export interface SheetColumn<T> {
  header: string;
  value: (row: T) => string | number | bigint | Date | null | undefined;
  width?: number;
}

/**
 * Neutralise l'injection de formules quand un CSV est ouvert dans un tableur (cellule commençant par = + - @).
 * Inutile en .xlsx : une cellule écrite comme texte n'y est jamais interprétée comme formule.
 */
const safeText = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

export async function writeSpreadsheet<T>(title: string, columns: SheetColumn<T>[], rows: T[], format: 'xlsx' | 'csv' = 'xlsx'): Promise<Buffer> {
  const cells = rows.map((row) => columns.map((c) => {
    const value = c.value(row);
    if (value === null || value === undefined) return '';
    if (typeof value === 'bigint') return Number(value);
    return typeof value === 'string' && format === 'csv' ? safeText(value) : value;
  }));
  if (format === 'csv') {
    const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
    const line = (values: unknown[]) => values.map((v) => (/[";\n]/.test(text(v)) ? `"${text(v).replace(/"/g, '""')}"` : text(v))).join(';');
    return Buffer.from(`﻿${[columns.map((c) => c.header), ...cells].map(line).join('\r\n')}\r\n`, 'utf8');
  }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(title.slice(0, 30), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map((c) => ({ header: c.header, width: c.width ?? Math.max(14, c.header.length + 4) }));
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04183F' } };
  sheet.addRows(cells);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export const spreadsheetHeaders = (name: string, format: 'xlsx' | 'csv') => ({
  'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'Content-Disposition': `attachment; filename="${name}.${format}"`,
  'Cache-Control': 'private, no-store',
});
