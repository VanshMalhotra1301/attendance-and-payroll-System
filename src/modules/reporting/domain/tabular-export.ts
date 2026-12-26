export type TabularCellValue = string | number | boolean | null | undefined;

export interface TabularColumn {
  readonly key: string;
  readonly label: string;
  readonly align?: 'left' | 'right';
}

export interface TabularExportInput {
  readonly title: string;
  readonly companyName: string;
  readonly generatedAtUtc: string;
  readonly filterSummary?: string;
  readonly columns: readonly TabularColumn[];
  readonly rows: readonly Record<string, TabularCellValue>[];
  readonly summaryPairs?: readonly { readonly label: string; readonly value: string }[];
}

function stringifyCell(value: TabularCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/**
 * Neutralize spreadsheet formula injection payloads while preserving real negative numbers.
 */
function sanitizeSpreadsheetFormula(raw: string): string {
  if (raw.length === 0) return raw;
  const first = raw[0]!;
  if (first === '-' && /^-?\d+(\.\d+)?$/.test(raw)) {
    return raw;
  }
  if (first === '=' || first === '+' || first === '@' || first === '-' || first === '\t' || first === '\r') {
    return `'${raw}`;
  }
  return raw;
}

function csvEscape(raw: string): string {
  const safe = sanitizeSpreadsheetFormula(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function serializeReportCsv(input: TabularExportInput): Uint8Array {
  const lines: string[] = [];
  lines.push(csvEscape(`# ${input.title} — ${input.companyName} (${input.generatedAtUtc})`));
  if (input.filterSummary) {
    lines.push(csvEscape(`# Filters: ${input.filterSummary}`));
  }
  lines.push(input.columns.map((c) => csvEscape(c.label)).join(','));
  for (const row of input.rows) {
    lines.push(input.columns.map((c) => csvEscape(stringifyCell(row[c.key]))).join(','));
  }
  const bom = '\uFEFF';
  return new TextEncoder().encode(bom + lines.join('\r\n') + '\r\n');
}

// ============================================================================
// Pure TypeScript OpenXML (.xlsx) ZIP Container Builder
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU16LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

interface ZipEntry {
  readonly path: string;
  readonly data: Uint8Array;
}

function buildZipStore(entries: readonly ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.path);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeU32LE(localHeader, 0, 0x04034b50);
    writeU16LE(localHeader, 4, 20);
    writeU16LE(localHeader, 6, 0x0800); // UTF-8 flag
    writeU16LE(localHeader, 8, 0); // compression method 0 = Store
    writeU16LE(localHeader, 10, 0);
    writeU16LE(localHeader, 12, 0);
    writeU32LE(localHeader, 14, crc);
    writeU32LE(localHeader, 18, size);
    writeU32LE(localHeader, 22, size);
    writeU16LE(localHeader, 26, nameBytes.length);
    writeU16LE(localHeader, 28, 0);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeU32LE(centralHeader, 0, 0x02014b50);
    writeU16LE(centralHeader, 4, 20);
    writeU16LE(centralHeader, 6, 20);
    writeU16LE(centralHeader, 8, 0x0800);
    writeU16LE(centralHeader, 10, 0);
    writeU16LE(centralHeader, 12, 0);
    writeU16LE(centralHeader, 14, 0);
    writeU32LE(centralHeader, 16, crc);
    writeU32LE(centralHeader, 20, size);
    writeU32LE(centralHeader, 24, size);
    writeU16LE(centralHeader, 28, nameBytes.length);
    writeU16LE(centralHeader, 30, 0);
    writeU16LE(centralHeader, 32, 0);
    writeU16LE(centralHeader, 34, 0);
    writeU16LE(centralHeader, 36, 0);
    writeU32LE(centralHeader, 38, 0);
    writeU32LE(centralHeader, 42, localOffset);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    localOffset += localHeader.length + size;
  }

  const centralSize = centralChunks.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  writeU32LE(eocd, 0, 0x06054b50);
  writeU16LE(eocd, 4, 0);
  writeU16LE(eocd, 6, 0);
  writeU16LE(eocd, 8, entries.length);
  writeU16LE(eocd, 10, entries.length);
  writeU32LE(eocd, 12, centralSize);
  writeU32LE(eocd, 16, localOffset);
  writeU16LE(eocd, 20, 0);

  const totalLength = localOffset + centralSize + eocd.length;
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const chunk of localChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(eocd, pos);
  return out;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colRef(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let ref = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    ref = String.fromCharCode(65 + rem) + ref;
    n = Math.floor((n - 1) / 26);
  }
  return ref;
}

function buildXlsxCellXml(colIdx: number, rowNum: number, val: TabularCellValue, styleIdx = 0): string {
  const ref = `${colRef(colIdx)}${rowNum}`;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `<c r="${ref}" s="${styleIdx}"><v>${val}</v></c>`;
  }
  const str = sanitizeSpreadsheetFormula(stringifyCell(val));
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${xmlEscape(str)}</t></is></c>`;
}

export function generateReportXlsxBytes(input: TabularExportInput): Uint8Array {
  const enc = new TextEncoder();
  const sheetRows: string[] = [];

  // Title banner rows
  sheetRows.push(
    `<row r="1">${buildXlsxCellXml(0, 1, `${input.title} — ${input.companyName}`, 1)}</row>`,
  );
  sheetRows.push(
    `<row r="2">${buildXlsxCellXml(
      0,
      2,
      `Generated UTC: ${input.generatedAtUtc}${input.filterSummary ? ` | ${input.filterSummary}` : ''}`,
      0,
    )}</row>`,
  );

  // Column header row (row 4)
  const headerCells = input.columns
    .map((c, idx) => buildXlsxCellXml(idx, 4, c.label, 1))
    .join('');
  sheetRows.push(`<row r="4">${headerCells}</row>`);

  // Data rows (starting row 5)
  input.rows.forEach((row, rIdx) => {
    const excelRow = 5 + rIdx;
    const cells = input.columns
      .map((c, cIdx) => buildXlsxCellXml(cIdx, excelRow, row[c.key], 0))
      .join('');
    sheetRows.push(`<row r="${excelRow}">${cells}</row>`);
  });

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    ${sheetRows.join('\n    ')}
  </sheetData>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Report" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  return buildZipStore([
    { path: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { path: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { path: 'xl/workbook.xml', data: enc.encode(workbookXml) },
    { path: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRelsXml) },
    { path: 'xl/styles.xml', data: enc.encode(stylesXml) },
    { path: 'xl/worksheets/sheet1.xml', data: enc.encode(worksheetXml) },
  ]);
}

// ============================================================================
// Pure TypeScript Multi-Page Tabular %PDF-1.4 Builder
// ============================================================================

function toAsciiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapePdfLiteral(text: string): string {
  return toAsciiSafe(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateToChars(text: string, maxChars: number): string {
  const safe = toAsciiSafe(text);
  if (safe.length <= maxChars) return safe;
  return maxChars > 3 ? `${safe.slice(0, maxChars - 2)}..` : safe.slice(0, maxChars);
}

export function generateReportPdfBytes(input: TabularExportInput): Uint8Array {
  // Landscape A4: 842 x 595 pt for comfortable multi-column tables
  const PAGE_W = 842;
  const PAGE_H = 595;
  const MARGIN_X = 36;
  const USABLE_W = PAGE_W - MARGIN_X * 2;
  const ROWS_PER_PAGE = 26;

  const colCount = Math.max(1, input.columns.length);
  const colWidth = USABLE_W / colCount;
  const maxCharsPerCell = Math.max(8, Math.floor((colWidth - 6) / 4.4));

  const chunksRows: Array<readonly Record<string, TabularCellValue>[]> = [];
  if (input.rows.length === 0) {
    chunksRows.push([]);
  } else {
    for (let i = 0; i < input.rows.length; i += ROWS_PER_PAGE) {
      chunksRows.push(input.rows.slice(i, i + ROWS_PER_PAGE));
    }
  }

  const totalPages = chunksRows.length;
  const pageStreams: string[] = chunksRows.map((pageRows, pageIdx) => {
    const ops: string[] = [];
    const drawText = (x: number, y: number, font: 'F1' | 'F2', size: number, text: string) => {
      ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${escapePdfLiteral(text)}) Tj ET`);
    };
    const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
      ops.push(`0.6 w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
    };

    let y = PAGE_H - 38;
    drawText(MARGIN_X, y, 'F2', 14, `${input.title} — ${input.companyName}`);
    drawText(PAGE_W - MARGIN_X - 95, y, 'F1', 9, `Page ${pageIdx + 1} of ${totalPages}`);
    y -= 14;
    const metaLine = `Generated UTC: ${input.generatedAtUtc}${input.filterSummary ? `   |   Filters: ${input.filterSummary}` : ''}`;
    drawText(MARGIN_X, y, 'F1', 8.5, truncateToChars(metaLine, 165));

    if (pageIdx === 0 && input.summaryPairs && input.summaryPairs.length > 0) {
      y -= 13;
      const summaryText = input.summaryPairs.map((s) => `${s.label}: ${s.value}`).join('   |   ');
      drawText(MARGIN_X, y, 'F2', 8.5, truncateToChars(summaryText, 165));
    }

    y -= 10;
    drawLine(MARGIN_X, y, PAGE_W - MARGIN_X, y);
    y -= 14;

    // Header row
    input.columns.forEach((col, cIdx) => {
      drawText(
        MARGIN_X + cIdx * colWidth,
        y,
        'F2',
        8,
        truncateToChars(col.label, maxCharsPerCell),
      );
    });
    y -= 6;
    drawLine(MARGIN_X, y, PAGE_W - MARGIN_X, y);
    y -= 13;

    if (pageRows.length === 0) {
      drawText(MARGIN_X, y, 'F1', 9, 'No records matched the selected tenant filters.');
    } else {
      for (const row of pageRows) {
        input.columns.forEach((col, cIdx) => {
          drawText(
            MARGIN_X + cIdx * colWidth,
            y,
            'F1',
            7.8,
            truncateToChars(stringifyCell(row[col.key]), maxCharsPerCell),
          );
        });
        y -= 15;
      }
    }

    drawText(
      MARGIN_X,
      24,
      'F1',
      7.5,
      `Confidential Tenant Report (${input.companyName}) · Strictly isolated workspace export`,
    );

    return `${ops.join('\n')}\n`;
  });

  // PDF Object layout:
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, then for each page (PageObj, ContentObj)
  const enc = new TextEncoder();
  const pageObjIds: number[] = [];
  const objects: string[] = [];

  // Placeholder slots for 1..4
  objects.push('');
  objects.push('');
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  let nextObjId = 5;
  for (const streamContent of pageStreams) {
    const pageObjId = nextObjId++;
    const contentObjId = nextObjId++;
    pageObjIds.push(pageObjId);

    const streamLen = enc.encode(streamContent).length;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamContent}endstream\nendobj\n`,
    );
  }

  objects[0] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`;

  const header = '%PDF-1.4\n';
  const chunks: string[] = [header];
  const offsets: number[] = [];
  let byteLen = enc.encode(header).length;

  for (const obj of objects) {
    offsets.push(byteLen);
    chunks.push(obj);
    byteLen += enc.encode(obj).length;
  }

  const xrefOffset = byteLen;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(xref, trailer);

  return enc.encode(chunks.join(''));
}
