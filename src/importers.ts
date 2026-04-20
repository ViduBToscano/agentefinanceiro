import type { DocumentItem, Transaction, TransactionKind } from './types';

const normalizeHeader = (value: string) =>
  value
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const parseAmount = (raw: string) => {
  const cleaned = raw.replaceAll(/\s/g, '').replaceAll('R$', '');
  let normalized = cleaned;

  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replaceAll('.', '').replace(',', '.')
        : cleaned.replaceAll(',', '');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalizeDate = (raw: string) => {
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const slashMatch = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slashMatch) return `${slashMatch[3]}-${slashMatch[2]}-${slashMatch[1]}`;

  const compactMatch = value.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compactMatch) return `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`;

  return new Date().toISOString().slice(0, 10);
};

const inferKind = (amount: number): Extract<TransactionKind, 'receita' | 'despesa'> =>
  amount >= 0 ? 'receita' : 'despesa';

const buildImportedTransaction = ({
  id,
  spaceId,
  accountId,
  counterparty,
  category,
  amount,
  date,
  notes,
}: {
  id: string;
  spaceId: string;
  accountId: string;
  counterparty: string;
  category: string;
  amount: number;
  date: string;
  notes: string;
}): Transaction => ({
  id,
  spaceId,
  accountId,
  counterparty,
  kind: inferKind(amount),
  category,
  amount,
  date,
  state: 'revisao_necessaria',
  notes,
});

export const detectDocumentType = (fileName: string): DocumentItem['type'] => {
  const normalized = fileName.toLowerCase();

  if (normalized.includes('boleto')) return 'boleto';
  if (normalized.includes('fatura')) return 'fatura';
  if (normalized.includes('contrato')) return 'contrato';
  if (normalized.includes('comprovante')) return 'comprovante';
  return 'declaracao';
};

export const readFileAsText = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export const parseCsvTransactions = ({
  fileName,
  content,
  spaceId,
  accountId,
  idSeed,
}: {
  fileName: string;
  content: string;
  spaceId: string;
  accountId: string;
  idSeed: string;
}) => {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0].split(delimiter).map(normalizeHeader);
  const dateIndex = headers.findIndex((header) => header.includes('data') || header.includes('date'));
  const counterpartyIndex = headers.findIndex(
    (header) =>
      header.includes('descricao') ||
      header.includes('descrição') ||
      header.includes('historico') ||
      header.includes('history') ||
      header.includes('memo') ||
      header.includes('name'),
  );
  const amountIndex = headers.findIndex(
    (header) => header.includes('valor') || header.includes('amount') || header.includes('montante'),
  );
  const categoryIndex = headers.findIndex((header) => header.includes('categoria') || header.includes('category'));

  if (dateIndex === -1 || counterpartyIndex === -1 || amountIndex === -1) return [];

  return lines.slice(1).map((line, index) => {
    const columns = line.split(delimiter);
    const amount = parseAmount(columns[amountIndex] ?? '0');
    return buildImportedTransaction({
      id: `${idSeed}-csv-${index}`,
      spaceId,
      accountId,
      counterparty: columns[counterpartyIndex] ?? `Linha ${index + 1}`,
      category: columns[categoryIndex] ?? 'Importação CSV',
      amount,
      date: normalizeDate(columns[dateIndex] ?? ''),
      notes: `Importado de ${fileName}`,
    });
  });
};

export const parseOfxTransactions = ({
  fileName,
  content,
  spaceId,
  accountId,
  idSeed,
}: {
  fileName: string;
  content: string;
  spaceId: string;
  accountId: string;
  idSeed: string;
}) => {
  const blocks = [...content.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)];

  return blocks.map((match, index) => {
    const block = match[1];
    const amount = parseAmount(block.match(/<TRNAMT>([^\r\n<]+)/i)?.[1] ?? '0');
    const name =
      block.match(/<NAME>([^\r\n<]+)/i)?.[1] ??
      block.match(/<MEMO>([^\r\n<]+)/i)?.[1] ??
      `Movimento OFX ${index + 1}`;
    const type = block.match(/<TRNTYPE>([^\r\n<]+)/i)?.[1]?.toUpperCase() ?? '';
    const category =
      type === 'DEBIT' || amount < 0
        ? 'Importação OFX débito'
        : 'Importação OFX crédito';

    return buildImportedTransaction({
      id: `${idSeed}-ofx-${index}`,
      spaceId,
      accountId,
      counterparty: name,
      category,
      amount,
      date: normalizeDate(block.match(/<DTPOSTED>([^\r\n<]+)/i)?.[1] ?? ''),
      notes: `Importado de ${fileName}`,
    });
  });
};
