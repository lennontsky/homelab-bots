import { describe, expect, it } from 'vitest';
import type { Debt, RecurringBill } from '../services/finance-api.js';
import {
  findUpcomingUnpaidItems,
  getMonthsInWindow,
} from './due-bills-reminder.js';

function makeBill(overrides: Partial<RecurringBill>): RecurringBill {
  return {
    id: 'bill-default',
    title: 'Conta Teste',
    categoryId: 'cat-1',
    scope: 'personal',
    expectedAmount: 10000,
    dueDay: 15,
    isActive: true,
    status: 'pending',
    skippedThisMonth: false,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeDebt(overrides: Partial<Debt>): Debt {
  return {
    id: 'debt-default',
    title: 'Dívida Teste',
    creditor: 'Banco',
    categoryId: 'cat-1',
    scope: 'personal',
    type: 'installments',
    installmentAmount: 25000,
    totalInstallments: 12,
    paidInstallments: 1,
    startMonthYear: '2026-01',
    dueDay: 15,
    isActive: true,
    currentInstallmentInMonth: 5,
    statusInMonth: 'pending',
    ...overrides,
  };
}

describe('due-bills-reminder', () => {
  it('retorna apenas contas não pagas atrasadas ou dentro da janela de dias', () => {
    const bills: RecurringBill[] = [
      makeBill({ id: 'b-atrasada', title: 'Água', dueDay: 10, status: 'pending' }),
      makeBill({ id: 'b-hoje', title: 'Luz', dueDay: 13, status: 'pending' }),
      makeBill({ id: 'b-3d', title: 'Internet', dueDay: 16, status: 'pending' }),
      makeBill({ id: 'b-4d', title: 'Condomínio', dueDay: 17, status: 'pending' }),
      makeBill({ id: 'b-paga', title: 'Aluguel', dueDay: 13, status: 'paid' }),
      makeBill({ id: 'b-skip', title: 'Gás', dueDay: 14, skippedThisMonth: true }),
    ];

    const debts: Debt[] = [
      makeDebt({ id: 'd-amanha', title: 'Cartão', dueDay: 14, statusInMonth: 'pending' }),
      makeDebt({ id: 'd-paga', title: 'Empréstimo', dueDay: 14, statusInMonth: 'paid' }),
      makeDebt({ id: 'd-na', title: 'Futura', dueDay: 14, statusInMonth: 'not_applicable' }),
    ];

    const items = findUpcomingUnpaidItems({
      bills,
      debts,
      todayIso: '2026-12-13',
      daysAhead: 3,
      monthYear: '2026-12',
    });

    expect(items.map((i) => i.id)).toEqual(['b-atrasada', 'b-hoje', 'd-amanha', 'b-3d']);
    expect(items[0]?.diffDays).toBe(-3);
    expect(items[1]?.diffDays).toBe(0);
    expect(items[2]?.diffDays).toBe(1);
    expect(items[3]?.diffDays).toBe(3);
  });

  it('detecta corretamente virada de mês na janela de 3 dias', () => {
    expect(getMonthsInWindow('2026-12-30', 3)).toEqual(['2026-12', '2027-01']);
    expect(getMonthsInWindow('2026-12-13', 3)).toEqual(['2026-12']);

    const janBills = [
      makeBill({ id: 'b-jan-1', title: 'Aluguel', dueDay: 1, status: 'pending' }),
      makeBill({ id: 'b-jan-5', title: 'IPTU', dueDay: 5, status: 'pending' }),
    ];

    const items = findUpcomingUnpaidItems({
      bills: janBills,
      debts: [],
      todayIso: '2026-12-30',
      daysAhead: 3,
      monthYear: '2027-01',
    });

    expect(items.map((i) => i.id)).toEqual(['b-jan-1']);
    expect(items[0]?.dueDateIso).toBe('2027-01-01');
    expect(items[0]?.diffDays).toBe(2);
  });
});
