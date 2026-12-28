import { normalizeText } from '../utils/format.js';
import type { Debt, RecurringBill } from './finance-api.js';
import type { ParsedReceipt } from './receipt-parser.js';

export type PendingPayable = {
  kind: 'recurring_bill' | 'debt';
  id: string;
  title: string;
  subtitle: string;
  expectedAmount: number;
  dueDay: number;
  categoryId: string | null;
};

export type RankedPayable = {
  payable: PendingPayable;
  score: number;
};

/**
 * Unifica contas fixas e parcelas de dívidas que ainda estão em aberto no mês.
 */
export function collectPendingPayables(
  bills: RecurringBill[],
  debts: Debt[],
): PendingPayable[] {
  const items: PendingPayable[] = [];

  for (const bill of bills) {
    if (!bill.isActive) continue;
    if (bill.status === 'paid' || bill.skippedThisMonth) continue;

    items.push({
      kind: 'recurring_bill',
      id: bill.id,
      title: bill.title,
      subtitle: `Conta fixa · dia ${String(bill.dueDay).padStart(2, '0')}`,
      expectedAmount: bill.expectedAmount,
      dueDay: bill.dueDay,
      categoryId: bill.categoryId,
    });
  }

  for (const debt of debts) {
    if (!debt.isActive) continue;
    if (debt.statusInMonth !== 'pending') continue;

    const installmentLabel = debt.currentInstallmentInMonth
      ? `parc. ${debt.currentInstallmentInMonth}/${debt.totalInstallments}`
      : 'parcela';

    items.push({
      kind: 'debt',
      id: debt.id,
      title: `${debt.title} (${debt.creditor})`,
      subtitle: `Dívida · ${installmentLabel} · dia ${String(debt.dueDay).padStart(2, '0')}`,
      expectedAmount: debt.installmentAmount,
      dueDay: debt.dueDay,
      categoryId: debt.categoryId,
    });
  }

  items.sort((a, b) => a.dueDay - b.dueDay || a.title.localeCompare(b.title));
  return items;
}

/**
 * Ranqueia as contas pendentes pela proximidade de valor e palavras-chave no comprovante/legenda.
 */
export function rankPayableMatches(
  payables: PendingPayable[],
  parsed: Pick<ParsedReceipt, 'amountCents' | 'recipient' | 'rawTextPreview'>,
  caption?: string,
): { ranked: RankedPayable[]; bestMatch: PendingPayable | null } {
  const searchable = normalizeText(
    [caption ?? '', parsed.recipient ?? '', parsed.rawTextPreview].join(' '),
  );

  const ranked: RankedPayable[] = payables.map((payable) => {
    let score = 0;

    if (parsed.amountCents !== null && payable.expectedAmount > 0) {
      const diff = Math.abs(parsed.amountCents - payable.expectedAmount);
      const ratio = diff / payable.expectedAmount;
      if (diff === 0) {
        score += 60;
      } else if (ratio <= 0.05) {
        score += 35;
      } else if (ratio <= 0.15) {
        score += 15;
      }
    }

    if (searchable) {
      const tokens = normalizeText(payable.title)
        .split(' ')
        .filter((t) => t.length >= 3);

      for (const token of tokens) {
        if (searchable.includes(token)) {
          score += 20;
        }
      }
    }

    return { payable, score };
  });

  ranked.sort((a, b) => b.score - a.score || a.payable.dueDay - b.payable.dueDay);

  const top = ranked[0];
  const bestMatch = top && top.score >= 20 ? top.payable : null;

  return { ranked, bestMatch };
}
