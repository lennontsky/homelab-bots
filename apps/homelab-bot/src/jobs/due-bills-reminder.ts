import { EmbedBuilder, type Client, type TextBasedChannel } from 'discord.js';
import cron from 'node-cron';
import type { BotContext } from '../handlers/receipt-flow.js';
import type { Debt, FinanceScope, RecurringBill } from '../services/finance-api.js';
import {
  formatCentsBrl,
  formatIsoDateBr,
  getMonthYear,
  getTodayIsoDate,
} from '../utils/format.js';

export type UpcomingUnpaidItem = {
  kind: 'recurring_bill' | 'debt';
  id: string;
  title: string;
  amountCents: number;
  dueDateIso: string;
  diffDays: number;
};

function parseIsoDayUtc(dateIso: string): Date {
  return new Date(`${dateIso}T00:00:00.000Z`);
}

function addDaysIso(dateIso: string, days: number): string {
  const dt = parseIsoDayUtc(dateIso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((parseIsoDayUtc(toIso).getTime() - parseIsoDayUtc(fromIso).getTime()) / msPerDay);
}

function buildDueDateIso(monthYear: string, dueDay: number): string {
  const [yStr, mStr] = monthYear.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, dueDay), lastDay);
  return `${monthYear}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Retorna os meses (YYYY-MM) cobertos pela janela [todayIso, todayIso + daysAhead].
 */
export function getMonthsInWindow(todayIso: string, daysAhead: number): string[] {
  const currentMonth = getMonthYear(todayIso);
  const endMonth = getMonthYear(addDaysIso(todayIso, daysAhead));
  return currentMonth === endMonth ? [currentMonth] : [currentMonth, endMonth];
}

/**
 * Filtra contas fixas e parcelas de dívidas ainda não pagas com vencimento atrasado ou dentro da janela.
 */
export function findUpcomingUnpaidItems(params: {
  bills: RecurringBill[];
  debts: Debt[];
  todayIso: string;
  daysAhead: number;
  monthYear: string;
}): UpcomingUnpaidItem[] {
  const { bills, debts, todayIso, daysAhead, monthYear } = params;
  const items: UpcomingUnpaidItem[] = [];

  for (const bill of bills) {
    if (!bill.isActive) continue;
    if (bill.status === 'paid' || bill.skippedThisMonth) continue;

    const dueDateIso = buildDueDateIso(monthYear, bill.dueDay);
    const diffDays = daysBetweenIso(todayIso, dueDateIso);
    if (diffDays <= daysAhead) {
      items.push({
        kind: 'recurring_bill',
        id: bill.id,
        title: bill.title,
        amountCents: bill.expectedAmount,
        dueDateIso,
        diffDays,
      });
    }
  }

  for (const debt of debts) {
    if (!debt.isActive) continue;
    if (debt.statusInMonth !== 'pending') continue;

    const dueDateIso = buildDueDateIso(monthYear, debt.dueDay);
    const diffDays = daysBetweenIso(todayIso, dueDateIso);
    if (diffDays <= daysAhead) {
      const parc = debt.currentInstallmentInMonth
        ? ` (parc. ${debt.currentInstallmentInMonth}/${debt.totalInstallments})`
        : '';
      items.push({
        kind: 'debt',
        id: debt.id,
        title: `${debt.title}${parc}`,
        amountCents: debt.installmentAmount,
        dueDateIso,
        diffDays,
      });
    }
  }

  items.sort((a, b) => a.diffDays - b.diffDays || a.title.localeCompare(b.title));
  return items;
}

function formatUrgencyTag(diffDays: number): string {
  if (diffDays < 0) return `🔴 **ATRASADA (${Math.abs(diffDays)}d)**`;
  if (diffDays === 0) return '🟠 **VENCE HOJE**';
  if (diffDays === 1) return '🟡 **Vence amanhã**';
  return `🔵 **Em ${diffDays} dias**`;
}

async function sendReminderForScope(
  client: Client,
  ctx: BotContext,
  scope: FinanceScope,
  channelId: string,
): Promise<void> {
  const todayIso = getTodayIsoDate(ctx.config.tz);
  const months = getMonthsInWindow(todayIso, ctx.config.reminderDaysAhead);

  const allItems: UpcomingUnpaidItem[] = [];
  for (const monthYear of months) {
    const [bills, debts] = await Promise.all([
      ctx.financeApi.listRecurringBills(monthYear, scope),
      ctx.financeApi.listDebts(monthYear, scope),
    ]);

    allItems.push(
      ...findUpcomingUnpaidItems({
        bills,
        debts,
        todayIso,
        daysAhead: ctx.config.reminderDaysAhead,
        monthYear,
      }),
    );
  }

  if (allItems.length === 0) {
    return;
  }

  const totalCents = allItems.reduce((acc, item) => acc + item.amountCents, 0);
  const scopeLabel = scope === 'business' ? 'PJ' : 'PF';

  const lines = allItems.map(
    (item) =>
      `${formatUrgencyTag(item.diffDays)} · **${item.title}** — **${formatCentsBrl(item.amountCents)}** *(venc. ${formatIsoDateBr(item.dueDateIso)})*`,
  );

  const embed = new EmbedBuilder()
    .setTitle(`⏰ Contas em aberto próximas do vencimento (${scopeLabel})`)
    .setColor(allItems.some((i) => i.diffDays <= 0) ? 0xef4444 : 0xf59e0b)
    .setDescription(lines.slice(0, 25).join('\n'))
    .setFooter({
      text: `${allItems.length} pendência(s) · Total previsto: ${formatCentsBrl(totalCents)} · Envie o comprovante aqui para dar baixa`,
    });

  const channel = await client.channels.fetch(channelId);
  if (channel && channel.isTextBased() && 'send' in channel) {
    await (channel as TextBasedChannel & { send: (opts: { embeds: EmbedBuilder[] }) => Promise<unknown> }).send({
      embeds: [embed],
    });
  }
}

/**
 * Executa a verificação de contas não pagas para PF e PJ e envia nos respectivos canais.
 */
export async function runDueBillsReminder(client: Client, ctx: BotContext): Promise<void> {
  await Promise.all([
    sendReminderForScope(client, ctx, 'personal', ctx.config.channelPf),
    sendReminderForScope(client, ctx, 'business', ctx.config.channelPj),
  ]);
}

/**
 * Agenda o disparo diário dos avisos de vencimento via node-cron.
 */
export function scheduleDueBillsReminder(client: Client, ctx: BotContext): cron.ScheduledTask {
  if (!cron.validate(ctx.config.reminderCron)) {
    throw new Error(`Expressão cron inválida em REMINDER_CRON: ${ctx.config.reminderCron}`);
  }

  return cron.schedule(
    ctx.config.reminderCron,
    () => {
      runDueBillsReminder(client, ctx).catch((err) => {
        console.error('[due-bills-reminder] Erro ao executar aviso de vencimentos:', err);
      });
    },
    { timezone: ctx.config.tz },
  );
}
