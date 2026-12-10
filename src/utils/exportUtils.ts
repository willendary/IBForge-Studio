import { RowRecord } from '../engine/types';
import { toFirebirdSqlLiteral } from '../engine/gridEditEngine';

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function rowsToCsv(columns: string[], rows: RowRecord[], delimiter = ';'): string {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    if (s.includes(delimiter) || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const header = columns.map(esc).join(delimiter);
  const body = rows.map((r) => columns.map((c) => esc(r[c])).join(delimiter));
  return [header, ...body].join('\n');
}

export function rowsToSqlInserts(
  tableName: string,
  columns: string[],
  rows: RowRecord[],
  columnTypes?: Record<string, string>
): string {
  const typeByUpper = new Map<string, string>();
  if (columnTypes) {
    for (const [k, v] of Object.entries(columnTypes)) {
      if (v) typeByUpper.set(k.toUpperCase(), v);
    }
  }
  return rows
    .map((r) => {
      const vals = columns.map((c) => {
        const dt = columnTypes?.[c] ?? typeByUpper.get(c.toUpperCase()) ?? '';
        return toFirebirdSqlLiteral(r[c] ?? null, dt);
      });
      return `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES (${vals.join(', ')});`;
    })
    .join('\n');
}

export function rowsToHtmlTable(title: string, columns: string[], rows: RowRecord[]): string {
  const escHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ths = columns.map((c) => `<th>${escHtml(c)}</th>`).join('');
  const trs = rows
    .map(
      (r) =>
        `<tr>${columns
          .map((c) => `<td>${r[c] === null || r[c] === undefined ? '<i>NULL</i>' : escHtml(String(r[c]))}</td>`)
          .join('')}</tr>`
    )
    .join('\n');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>body{font-family:sans-serif;padding:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:6px 10px;text-align:left;font-size:13px}th{background:#f1f5f9}</style></head><body><h2>${escHtml(title)}</h2><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></body></html>`;
}

export function rowsToXml(tableName: string, columns: string[], rows: RowRecord[]): string {
  const escXml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const items = rows
    .map(
      (r) =>
        `  <ROW>\n${columns
          .map((c) => `    <${c}>${r[c] === null || r[c] === undefined ? '' : escXml(String(r[c]))}</${c}>`)
          .join('\n')}\n  </ROW>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${tableName}>\n${items}\n</${tableName}>`;
}

export function toHexDump(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const slice = bytes.slice(offset, offset + 16);
    const hex = Array.from(slice)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ')
      .padEnd(47, ' ');
    const ascii = Array.from(slice)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${offset.toString(16).padStart(8, '0').toUpperCase()}  ${hex}  |${ascii}|`);
  }
  return lines.join('\n') || '00000000  (vazio)';
}

export function rowsToExcelXml(sheetName: string, columns: string[], rows: RowRecord[]): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const headerCells = columns
    .map((c) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${esc(c)}</Data></Cell>`)
    .join('');
  const bodyRows = rows
    .map((r) => {
      const cells = columns
        .map((c) => {
          const val = r[c];
          if (val === null || val === undefined) return '<Cell><Data ss:Type="String"></Data></Cell>';
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<Cell><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${esc(String(val))}</Data></Cell>`;
        })
        .join('');
      return `   <Row>${cells}</Row>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/></Style>
 </Styles>
 <Worksheet ss:Name="${esc(sheetName.slice(0, 31))}">
  <Table>
   <Row>${headerCells}</Row>
${bodyRows}
  </Table>
 </Worksheet>
</Workbook>`;
}

export function rowsToMarkdown(columns: string[], rows: RowRecord[]): string {
  const header = `| ${columns.join(' | ')} |`;
  const sep = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map(
    (r) => `| ${columns.map((c) => (r[c] === null || r[c] === undefined ? 'NULL' : String(r[c]).replace(/\|/g, '\\|'))).join(' | ')} |`
  );
  return [header, sep, ...body].join('\n');
}

