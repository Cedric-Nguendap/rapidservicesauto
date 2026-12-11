import { describe, expect, it } from 'vitest';
import { headerKey, parseCsv, readSpreadsheet, writeSpreadsheet } from './spreadsheet';

const columns = [{ header: 'Réf. interne', value: (r: { a: string }) => r.a }, { header: 'Prix', value: () => 26_100n }];

describe('tableurs', () => {
  it('lit les CSV français, guillemets et séparateurs compris', () => {
    expect(parseCsv('a;b\r\n"x;1";"dit ""oui"""\n')).toEqual([['a', 'b'], ['x;1', 'dit "oui"']]);
    expect(headerKey('Réf. interne ')).toBe('ref_interne');
  });
  it('relit un fichier Excel exporté', async () => {
    const buffer = await writeSpreadsheet('Test', columns, [{ a: 'RSA-1' }]);
    expect(await readSpreadsheet(new File([new Uint8Array(buffer)], 'test.xlsx'))).toEqual([{ ref_interne: 'RSA-1', prix: '26100' }]);
  });
  it('neutralise les formules à l’export', async () => {
    expect((await writeSpreadsheet('Test', columns, [{ a: '=HYPERLINK("x")' }], 'csv')).toString()).toContain("'=HYPERLINK");
  });
});
