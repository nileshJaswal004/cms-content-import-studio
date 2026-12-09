const _env = typeof process !== 'undefined' && process.env ? process.env : {};
export const DEFAULT_MAX_BYTES = Number(_env.MAX_CSV_MB || 25) * 1024 * 1024; // 25 MB default
export const DEFAULT_MAX_ROWS = Number(_env.MAX_CSV_ROWS || 10000);

export class CsvParseError extends Error {
  constructor(message, code = 'CSV_PARSE_ERROR', details = {}) {
    super(message);
    this.name = 'CsvParseError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Decode a Buffer, Uint8Array, or string as strict UTF-8, strip UTF-8 BOM, and parse RFC-4180 CSV.
 * Works identically in both Node.js and modern browsers.
 * Rejects malformed quotes, blank/duplicate headers, inconsistent row lengths, and limit violations.
 */
export function parseCsv(input, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;

  let text;
  const isBinary =
    (typeof Buffer !== 'undefined' && Buffer.isBuffer(input)) || input instanceof Uint8Array;
  if (isBinary) {
    if (input.byteLength > maxBytes) {
      throw new CsvParseError(
        `CSV file exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
        'FILE_TOO_LARGE',
        { byteLength: input.byteLength, maxBytes }
      );
    }
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      text = decoder.decode(input);
    } catch {
      throw new CsvParseError('File is not valid UTF-8.', 'INVALID_UTF8');
    }
  } else if (typeof input === 'string') {
    const byteLength = new TextEncoder().encode(input).byteLength;
    if (byteLength > maxBytes) {
      throw new CsvParseError(
        `CSV content exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
        'FILE_TOO_LARGE',
        { byteLength, maxBytes }
      );
    }
    text = input;
  } else {
    throw new CsvParseError('CSV input must be a Buffer, Uint8Array, or string.', 'INVALID_INPUT');
  }

  // Strip UTF-8 BOM if present
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  if (text.trim().length === 0) {
    throw new CsvParseError('CSV file is empty.', 'EMPTY_FILE');
  }

  const rawRows = parseRfc4180Rows(text);

  // Drop trailing completely empty line if present at EOF
  while (
    rawRows.length > 0 &&
    rawRows[rawRows.length - 1].length === 1 &&
    rawRows[rawRows.length - 1][0] === ''
  ) {
    rawRows.pop();
  }

  if (rawRows.length === 0) {
    throw new CsvParseError('CSV file contains no header row.', 'NO_HEADERS');
  }

  const headers = rawRows[0].map((h) => h.trim());
  const seenHeaders = new Set();
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    if (!header) {
      throw new CsvParseError(
        `Blank header found at column ${i + 1}. Every column must have a non-empty header.`,
        'BLANK_HEADER',
        { columnIndex: i }
      );
    }
    const normalized = header.toLowerCase();
    if (seenHeaders.has(normalized)) {
      throw new CsvParseError(
        `Duplicate header "${header}" found. Column headers must be unique.`,
        'DUPLICATE_HEADER',
        { header, columnIndex: i }
      );
    }
    seenHeaders.add(normalized);
  }

  const dataRows = rawRows.slice(1);
  if (dataRows.length === 0) {
    throw new CsvParseError('CSV file contains headers but no data rows.', 'NO_DATA_ROWS');
  }

  if (dataRows.length > maxRows) {
    throw new CsvParseError(
      `CSV contains ${dataRows.length} data rows, exceeding the limit of ${maxRows} rows.`,
      'TOO_MANY_ROWS',
      { rowCount: dataRows.length, maxRows }
    );
  }

  const records = [];
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 1;
    if (row.length !== headers.length) {
      throw new CsvParseError(
        `Row ${rowNumber} has ${row.length} column(s), expected ${headers.length} to match headers.`,
        'INCONSISTENT_ROW_LENGTH',
        { rowNumber, actualColumns: row.length, expectedColumns: headers.length }
      );
    }
    const record = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = row[c];
    }
    records.push({ rowNumber, values: record });
  }

  return { headers, rows: records };
}

function parseRfc4180Rows(text) {
  const rows = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStarted = false;
  let justClosedQuote = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        currentRow.push(currentField);
        currentField = '';
        fieldStarted = false;
        justClosedQuote = false;
      } else if (ch === '\r') {
        if (i + 1 < text.length && text[i + 1] === '\n') {
          i++;
        }
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        fieldStarted = false;
        justClosedQuote = false;
      } else if (ch === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        fieldStarted = false;
        justClosedQuote = false;
      } else {
        throw new CsvParseError(
          `Malformed CSV: unexpected character "${ch}" after closing quote near row ${rows.length + 1}.`,
          'MALFORMED_CSV',
          { rowIndex: rows.length + 1 }
        );
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted) {
        throw new CsvParseError(
          `Malformed CSV: unescaped quote inside unquoted field near row ${rows.length + 1}.`,
          'MALFORMED_CSV',
          { rowIndex: rows.length + 1 }
        );
      }
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
    } else if (ch === '\r') {
      if (i + 1 < text.length && text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
    } else {
      currentField += ch;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    throw new CsvParseError(
      `Malformed CSV: unclosed quoted field starting before end of file (row ${rows.length + 1}).`,
      'UNCLOSED_QUOTE',
      { rowIndex: rows.length + 1 }
    );
  }

  if (fieldStarted || currentRow.length > 0 || justClosedQuote) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}
