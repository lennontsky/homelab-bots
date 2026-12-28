import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FinanceScope } from './finance-api.js';

export type StoredReceipt = {
  absolutePath: string;
  relativePath: string;
};

function sanitizeSlug(name: string): string {
  const base = path.basename(name, path.extname(name));
  const slug = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);

  return slug || 'comprovante';
}

function resolveExtension(originalFilename: string, contentType?: string | null): string {
  const ext = path.extname(originalFilename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (ext && ext.length <= 6) {
    return ext;
  }
  if (contentType?.includes('pdf')) return '.pdf';
  if (contentType?.includes('png')) return '.png';
  if (contentType?.includes('webp')) return '.webp';
  return '.jpg';
}

/**
 * Salva o arquivo de comprovante no HDD organizado por <escopo>/<AAAA>/<MM>/.
 */
export async function saveReceiptFile(params: {
  receiptsDir: string;
  scope: FinanceScope;
  originalFilename: string;
  contentType?: string | null;
  buffer: Buffer;
  now?: Date;
}): Promise<StoredReceipt> {
  const now = params.now ?? new Date();
  const scopeFolder = params.scope === 'business' ? 'pj' : 'pf';
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  const relativeDir = path.join(scopeFolder, year, month);
  const targetDir = path.join(params.receiptsDir, relativeDir);
  await mkdir(targetDir, { recursive: true });

  const slug = sanitizeSlug(params.originalFilename);
  const ext = resolveExtension(params.originalFilename, params.contentType);
  const fileName = `${year}${month}${day}-${hh}${mm}${ss}-${slug}${ext}`;
  const absolutePath = path.join(targetDir, fileName);
  const relativePath = path.join(relativeDir, fileName).replace(/\\/g, '/');

  await writeFile(absolutePath, params.buffer);

  return { absolutePath, relativePath };
}

/**
 * Remove o comprovante salvo em disco (ex.: quando o usuário cancela a operação).
 */
export async function deleteReceiptFile(absolutePath: string): Promise<void> {
  try {
    await unlink(absolutePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      throw err;
    }
  }
}
