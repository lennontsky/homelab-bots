import { describe, expect, it } from 'vitest';
import {
  clampToNotFuture,
  parseBrlToCents,
} from '../utils/format.js';
import {
  collectPendingPayables,
  rankPayableMatches,
} from './bill-matcher.js';
import type { Debt, RecurringBill } from './finance-api.js';
import { extractReceiptFieldsFromText } from './receipt-parser.js';

describe('format utils', () => {
  it('converte diferentes formatos de reais para centavos', () => {
    expect(parseBrlToCents('189,90')).toBe(18990);
    expect(parseBrlToCents('R$ 1.250,50')).toBe(125050);
    expect(parseBrlToCents('45')).toBe(4500);
    expect(parseBrlToCents('45.90')).toBe(4590);
    expect(parseBrlToCents('0,00')).toBeNull();
    expect(parseBrlToCents('abc')).toBeNull();
  });

  it('faz clamp de data futura ou inválida para todayIso', () => {
    expect(clampToNotFuture('2026-12-12', '2026-12-13')).toBe('2026-12-12');
    expect(clampToNotFuture('2026-12-20', '2026-12-13')).toBe('2026-12-13');
    expect(clampToNotFuture('2026-02-31', '2026-12-13')).toBe('2026-12-13');
    expect(clampToNotFuture(null, '2026-12-13')).toBe('2026-12-13');
  });
});

describe('extractReceiptFieldsFromText', () => {
  it('extrai valor, data por extenso e destinatário de comprovante estilo Nubank', () => {
    const text = `
      Comprovante de transferência
      12 DEZ 2026 - 14:32:10
      Valor
      R$ 189,90
      Tipo de transferência
      Pix
      Destino
      Nome
      CEMIG DISTRIBUICAO S.A
      Instituição
      BANCO DO BRASIL
    `;

    const parsed = extractReceiptFieldsFromText(text, undefined, 'pdf');
    expect(parsed.amountCents).toBe(18990);
    expect(parsed.dateIso).toBe('2026-12-12');
  });

  it('extrai valor, data numérica e recebedor de comprovante estilo Inter/Itaú', () => {
    const text = `
      Comprovante de pagamento Pix
      Data da transação: 05/12/2026
      Valor pago: R$ 1.250,00
      Recebedor: Imobiliaria Central Ltda
    `;

    const parsed = extractReceiptFieldsFromText(text, undefined, 'image');
    expect(parsed.amountCents).toBe(125000);
    expect(parsed.dateIso).toBe('2026-12-05');
    expect(parsed.recipient).toBe('Imobiliaria Central Ltda');
  });

  it('usa legenda como fallback quando OCR não retorna texto', () => {
    const parsed = extractReceiptFieldsFromText('', 'internet 119,90', 'image');
    expect(parsed.amountCents).toBe(11990);
    expect(parsed.dateIso).toBeNull();
  });
});

describe('bill-matcher', () => {
  const bills: RecurringBill[] = [
    {
      id: 'bill-1',
      title: 'Energia Cemig',
      categoryId: 'cat-1',
      scope: 'personal',
      expectedAmount: 18990,
      dueDay: 15,
      isActive: true,
      status: 'pending',
      skippedThisMonth: false,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'bill-2',
      title: 'Internet Vivo',
      categoryId: 'cat-1',
      scope: 'personal',
      expectedAmount: 12000,
      dueDay: 10,
      isActive: true,
      status: 'paid',
      skippedThisMonth: false,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const debts: Debt[] = [
    {
      id: 'debt-1',
      title: 'Notebook Trabalho',
      creditor: 'Nubank',
      categoryId: 'cat-2',
      scope: 'personal',
      type: 'installments',
      installmentAmount: 45000,
      totalInstallments: 10,
      paidInstallments: 3,
      startMonthYear: '2026-09',
      dueDay: 20,
      isActive: true,
      currentInstallmentInMonth: 4,
      statusInMonth: 'pending',
    },
  ];

  it('filtra contas pagas e sugere melhor match por valor e palavra-chave', () => {
    const payables = collectPendingPayables(bills, debts);
    expect(payables).toHaveLength(2);

    const { bestMatch } = rankPayableMatches(
      payables,
      {
        amountCents: 18990,
        recipient: 'CEMIG DISTRIBUICAO',
        rawTextPreview: 'cemig energia eletrica',
      },
      'luz',
    );

    expect(bestMatch?.id).toBe('bill-1');
  });
});
