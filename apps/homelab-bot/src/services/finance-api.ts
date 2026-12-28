export type FinanceScope = 'personal' | 'business';
export type TransactionType = 'expense' | 'income';
export type PaymentMethod =
  | 'pix'
  | 'credit_card'
  | 'debit_card'
  | 'meal_voucher'
  | 'cash';

export type Category = {
  id: string;
  name: string;
  color: string;
  icon: string;
  type: TransactionType;
  scope: FinanceScope;
  isDefault: boolean;
  createdAt: string;
};

export type RecurringBill = {
  id: string;
  title: string;
  categoryId: string | null;
  scope: FinanceScope;
  expectedAmount: number;
  dueDay: number;
  isActive: boolean;
  status?: 'pending' | 'paid';
  paidAmount?: number;
  paidAt?: string;
  paidTransactionId?: string;
  skippedThisMonth?: boolean;
  createdAt: string;
};

export type Debt = {
  id: string;
  title: string;
  creditor: string;
  categoryId: string | null;
  scope: FinanceScope;
  type: 'installments' | 'free';
  installmentAmount: number;
  totalInstallments: number;
  paidInstallments: number;
  startMonthYear: string;
  dueDay: number;
  isActive: boolean;
  currentInstallmentInMonth?: number | null;
  isProjectedInMonth?: boolean;
  statusInMonth?: 'paid' | 'pending' | 'not_applicable';
  paidAmountInMonth?: number;
  paidAtInMonth?: string;
  remainingBalance?: number;
};

export type PayRecurringBillPayload = {
  actualAmount: number;
  paymentMethod?: PaymentMethod;
  memberId?: string | null;
  monthYear?: string;
  paidAt?: string;
};

export type PayDebtPayload = {
  monthYear?: string;
  actualAmount?: number;
  paymentMethod?: PaymentMethod;
  memberId?: string | null;
  paidAt?: string;
};

export type CreateTransactionPayload = {
  type: TransactionType;
  scope: FinanceScope;
  amount: number;
  description: string;
  categoryId: string;
  paymentMethod?: PaymentMethod;
  memberId?: string | null;
  transactionDate?: string;
};

export type TransactionResponse = {
  id: string;
  type: TransactionType;
  scope: FinanceScope;
  amount: number;
  description: string;
  transactionDate: string;
};

/**
 * Cliente HTTP tipado para a API interna do Finance Tracker.
 */
export class FinanceApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    };

    const res = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw new Error(
        `Finance API ${init?.method ?? 'GET'} ${path} falhou (${res.status}): ${errorText}`,
      );
    }

    if (res.status === 204) {
      return undefined as T;
    }

    return (await res.json()) as T;
  }

  async health(): Promise<{ status: string }> {
    return this.request('/api/health');
  }

  async listCategories(scope: FinanceScope, type?: TransactionType): Promise<Category[]> {
    const qs = new URLSearchParams({ scope });
    if (type) qs.set('type', type);
    return this.request<Category[]>(`/api/categories?${qs.toString()}`);
  }

  async listRecurringBills(monthYear: string, scope: FinanceScope): Promise<RecurringBill[]> {
    const qs = new URLSearchParams({ monthYear, scope });
    return this.request<RecurringBill[]>(`/api/recurring-bills?${qs.toString()}`);
  }

  async payRecurringBill(id: string, payload: PayRecurringBillPayload): Promise<unknown> {
    return this.request(`/api/recurring-bills/${id}/pay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async listDebts(monthYear: string, scope: FinanceScope): Promise<Debt[]> {
    const qs = new URLSearchParams({ monthYear, scope });
    return this.request<Debt[]>(`/api/debts?${qs.toString()}`);
  }

  async payDebt(id: string, payload: PayDebtPayload): Promise<unknown> {
    return this.request(`/api/debts/${id}/pay`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async createTransaction(payload: CreateTransactionPayload): Promise<TransactionResponse> {
    return this.request<TransactionResponse>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}
