import type { ImportedMatchData, MatchData } from '../types/MatchData';

async function validatedMatches(records: unknown[], source: string, importDate?: string): Promise<ImportedMatchData> {
  const { formatSchemaIssues, MatchDataSchema } = await import('../core/ingestionSchemas.ts');
  const matches: MatchData[] = [];
  const quarantinedRecords: NonNullable<ImportedMatchData['quarantinedRecords']> = [];
  records.forEach((record, index) => {
    const result = MatchDataSchema.safeParse(record);
    if (result.success) matches.push(result.data);
    else quarantinedRecords.push({ index, issues: formatSchemaIssues(result.error.issues) });
  });
  if (!matches.length) {
    const firstIssues = quarantinedRecords[0]?.issues.join('; ') || 'No match records were provided';
    throw new Error(`No valid match records found. First invalid record: ${firstIssues}`);
  }
  return {
    matches,
    source,
    importDate: importDate || new Date().toISOString(),
    ...(quarantinedRecords.length ? { quarantinedRecords } : {}),
  };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else cell += character;
  }
  cells.push(cell.trim());
  return cells;
}

export class DataService {
  async parseJsonMatchData(jsonString: string): Promise<ImportedMatchData> {
    try {
      const parsed = JSON.parse(jsonString);

      if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.matches)) {
        if (parsed.source !== undefined && typeof parsed.source !== 'string') {
          throw new Error('Invalid JSON envelope: source must be a string');
        }
        if (parsed.importDate !== undefined && (typeof parsed.importDate !== 'string' || Number.isNaN(Date.parse(parsed.importDate)))) {
          throw new Error('Invalid JSON envelope: importDate must be a valid date string');
        }
        return validatedMatches(parsed.matches, parsed.source || 'JSON import', parsed.importDate);
      }

      if (Array.isArray(parsed)) {
        return validatedMatches(parsed, 'JSON array');
      }

      throw new Error('Invalid JSON format: expected an array of matches or an object with a "matches" array');
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error('Invalid JSON format: ' + error.message);
      }
      throw error;
    }
  }

  async parseCsvMatchData(csvString: string): Promise<ImportedMatchData> {
    try {
      const lines = csvString.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
      if (lines.length < 2) {
        throw new Error('CSV file is empty or contains only headers');
      }

      const headers = parseCsvLine(lines[0]);
      const records: unknown[] = [];

      for (let i = 1; i < lines.length; i++) {
        const values = parseCsvLine(lines[i]);

        const row: Record<string, string> = {};
        headers.forEach((header, index) => {
          row[header] = values[index] || '';
        });

        records.push({
          matchId: row['matchId'],
          gameNumber: Number(row['gameNumber']),
          patch: row['patch'],
          region: row['region'] || 'Unknown',
          tier: row['tier'] || 'Unknown',
          teams: {
            blue: row['blueTeam'],
            red: row['redTeam'],
          },
          participants: [],
          bans: [],
          picks: [],
          winner: row['winner']?.toLowerCase(),
          duration: Number(row['duration']),
          timestamp: Number(row['timestamp']),
        });
      }

      return validatedMatches(records, 'CSV import');
    } catch (error) {
      if (error instanceof Error) {
        throw new Error('CSV parsing failed: ' + error.message);
      }
      throw error;
    }
  }

  async importFromFile(file: File): Promise<ImportedMatchData> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = async (event) => {
        const content = event.target?.result as string;
        if (!content) {
          reject(new Error('File is empty'));
          return;
        }

        try {
          const extension = file.name.split('.').pop()?.toLowerCase();
          let result: ImportedMatchData;

          if (extension === 'json') {
            result = await this.parseJsonMatchData(content);
          } else if (extension === 'csv') {
            result = await this.parseCsvMatchData(content);
          } else {
            reject(new Error('Unsupported file type. Please use JSON or CSV files.'));
            return;
          }

          result.source = file.name;
          resolve(result);
        } catch (error) {
          reject(error);
        }
      };

      reader.onerror = () => {
        reject(new Error('Failed to read file'));
      };

      reader.readAsText(file);
    });
  }

  exportDraftState(draftState: unknown): string {
    return JSON.stringify(draftState, null, 2);
  }

  downloadJson(data: unknown, filename: string) {
    const jsonString = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

export const dataService = new DataService();
