export function parseCsvLine(line: string, { trimCells = false }: { trimCells?: boolean } = {}): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === ',' && !quoted) {
      cells.push(trimCells ? cell.trim() : cell);
      cell = '';
    } else {
      cell += character;
    }
  }
  cells.push(trimCells ? cell.trim() : cell);
  return cells;
}

export function parseCsvRows(text: string, { stripBom = true, trimCells = false }: { stripBom?: boolean; trimCells?: boolean } = {}) {
  const source = stripBom ? text.replace(/^\uFEFF/, '') : text;
  const lines = source.split(/\r?\n/).filter(Boolean);
  const headerLine = lines.shift();
  if (!headerLine) return [];
  const headers = parseCsvLine(headerLine, { trimCells });
  return lines.map((line) => {
    const values = parseCsvLine(line, { trimCells });
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
  });
}