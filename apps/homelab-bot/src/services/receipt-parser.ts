import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extractText } from 'unpdf';
import { normalizeText, parseBrlToCents } from '../utils/format.js';

const execFileAsync = promisify(execFile);

export type ParsedReceipt = {
  amountCents: number | null;
  dateIso: string | null;
  recipient: string | null;
  rawTextPreview: string;
  sourceKind: 'pdf' | 'image' | 'unknown';
};

const PT_MONTHS: Record<string, string> = {
  jan: '01',
  janeiro: '01',
  fev: '02',
  fevereiro: '02',
  mar: '03',
  marco: '03',
  abr: '04',
  abril: '04',
  mai: '05',
  maio: '05',
  jun: '06',
  junho: '06',
  jul: '07',
  julho: '07',
  ago: '08',
  agosto: '08',
  set: '09',
  setembro: '09',
  out: '10',
  outubro: '10',
  nov: '11',
  novembro: '11',
  dez: '12',
  dezembro: '12',
};

function extractAmountFromText(text: string): number | null {
  // 1. Priorizar valores explícitos perto de rótulos comuns de comprovantes PIX
  const labeledPatterns = [
    /(?:valor(?:\s+(?:da\s+transfer[êe]ncia|pago|total|do\s+pix))?|total\s+a\s+pagar)\s*[:\n]?\s*R?\$?\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/gi,
    /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/gi,
  ];

  for (const regex of labeledPatterns) {
    const match = regex.exec(text);
    if (match?.[1]) {
      const cents = parseBrlToCents(match[1]);
      if (cents !== null) return cents;
    }
  }

  // 2. Fallback para qualquer valor decimal com vírgula
  const genericMatch = /\b(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})\b/.exec(text);
  if (genericMatch?.[1]) {
    return parseBrlToCents(genericMatch[1]);
  }

  return null;
}

function extractDateFromText(text: string): string | null {
  // DD/MM/YYYY ou DD-MM-YYYY
  const numericMatch = /\b(\d{2})[\/\-](\d{2})[\/\-](20\d{2})\b/.exec(text);
  if (numericMatch?.[1] && numericMatch[2] && numericMatch[3]) {
    const [, dd, mm, yyyy] = numericMatch;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  // Padrão Nubank/Inter: "12 DEZ 2026" ou "12 de dezembro de 2026"
  const normalized = normalizeText(text);
  const textMonthMatch = /\b(\d{1,2})\s+(?:de\s+)?([a-z]{3,9})\s+(?:de\s+)?(20\d{2})\b/.exec(
    normalized,
  );
  if (textMonthMatch?.[1] && textMonthMatch[2] && textMonthMatch[3]) {
    const dd = textMonthMatch[1].padStart(2, '0');
    const mm = PT_MONTHS[textMonthMatch[2]];
    const yyyy = textMonthMatch[3];
    if (mm) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  return null;
}

function extractRecipientFromText(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const labelRegex =
    /^(?:para|destinat[áa]rio|recebedor|favorecido|benefici[áa]rio|nome\s+do\s+destinat[áa]rio|dados\s+do\s+recebedor|quem\s+recebeu)\s*[:\-]?\s*(.*)$/i;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const match = labelRegex.exec(line);
    if (!match) continue;

    const inline = match[1]?.trim();
    if (inline && inline.length >= 3 && !/^(nome|cpf|cnpj|institui)/i.test(inline)) {
      return inline.slice(0, 80);
    }

    // Procura nas próximas 2 linhas caso o nome venha logo abaixo do cabeçalho (ex: "Nome\nCEMIG...")
    for (let offset = 1; offset <= 2; offset += 1) {
      const next = lines[i + offset];
      if (!next) continue;
      const nomeInline = /^nome\s*[:\-]?\s*(.+)$/i.exec(next);
      if (nomeInline?.[1]) {
        return nomeInline[1].trim().slice(0, 80);
      }
      if (!/^(nome|cpf|cnpj|chave|institui|banco|ag[êe]ncia|conta)/i.test(next)) {
        return next.slice(0, 80);
      }
    }
  }

  return null;
}

/**
 * Extrai valor, data e recebedor a partir do texto bruto (OCR/PDF) e da legenda opcional.
 */
export function extractReceiptFieldsFromText(
  text: string,
  caption?: string,
  sourceKind: ParsedReceipt['sourceKind'] = 'unknown',
): ParsedReceipt {
  let amountCents = extractAmountFromText(text);
  if (amountCents === null && caption) {
    amountCents = extractAmountFromText(caption);
  }

  let dateIso = extractDateFromText(text);
  if (dateIso === null && caption) {
    dateIso = extractDateFromText(caption);
  }

  const recipient = extractRecipientFromText(text);
  const rawTextPreview = text.replace(/\s+/g, ' ').trim().slice(0, 300);

  return {
    amountCents,
    dateIso,
    recipient,
    rawTextPreview,
    sourceKind,
  };
}

/**
 * Lê um anexo de comprovante (PDF nativo ou imagem via Tesseract OCR sob demanda).
 */
export async function parseReceiptBuffer(params: {
  buffer: Buffer;
  filename: string;
  contentType?: string | null;
  filePath: string;
  caption?: string;
  tesseractBin?: string;
}): Promise<ParsedReceipt> {
  const isPdf =
    params.contentType?.toLowerCase().includes('pdf') ||
    params.filename.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    try {
      const result = await extractText(new Uint8Array(params.buffer), { mergePages: true });
      const text = typeof result.text === 'string' ? result.text : '';
      return extractReceiptFieldsFromText(text, params.caption, 'pdf');
    } catch (err) {
      console.warn('[receipt-parser] Falha ao ler texto do PDF:', err);
      return extractReceiptFieldsFromText('', params.caption, 'pdf');
    }
  }

  const tesseractBin = params.tesseractBin || 'tesseract';
  try {
    const { stdout } = await execFileAsync(
      tesseractBin,
      [params.filePath, 'stdout', '-l', 'por', '--psm', '6'],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
    );
    return extractReceiptFieldsFromText(stdout, params.caption, 'image');
  } catch (err) {
    console.warn(
      `[receipt-parser] Tesseract (${tesseractBin}) indisponível ou falhou; seguindo para revisão manual:`,
      err instanceof Error ? err.message : err,
    );
    return extractReceiptFieldsFromText('', params.caption, 'image');
  }
}
