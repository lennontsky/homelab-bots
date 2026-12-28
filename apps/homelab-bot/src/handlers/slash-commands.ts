import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type Interaction,
} from 'discord.js';
import {
  getMemberIdForUser,
  getScopeForChannel,
  getUserLabel,
  isAuthorizedContext,
} from '../config.js';
import type { FinanceScope, PaymentMethod, TransactionType } from '../services/finance-api.js';
import {
  clampToNotFuture,
  formatCentsBrl,
  formatIsoDateBr,
  getTodayIsoDate,
  parseBrlToCents,
} from '../utils/format.js';
import type { BotContext } from './receipt-flow.js';

type QuickTxSession = {
  id: string;
  userId: string;
  userLabel: string;
  memberId: string | null;
  scope: FinanceScope;
  type: TransactionType;
  amountCents: number;
  description: string;
  paymentMethod: PaymentMethod;
  dateIso: string;
  createdAt: number;
};

const QUICK_TX_TTL_MS = 15 * 60 * 1000;
const quickSessions = new Map<string, QuickTxSession>();

const PAYMENT_CHOICES: { name: string; value: PaymentMethod }[] = [
  { name: 'PIX', value: 'pix' },
  { name: 'Cartão de Crédito', value: 'credit_card' },
  { name: 'Cartão de Débito', value: 'debit_card' },
  { name: 'VR / VA', value: 'meal_voucher' },
  { name: 'Dinheiro', value: 'cash' },
];

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  pix: 'PIX',
  credit_card: 'Cartão de Crédito',
  debit_card: 'Cartão de Débito',
  meal_voucher: 'VR / VA',
  cash: 'Dinheiro',
};

function cleanupQuickSessions(): void {
  const cutoff = Date.now() - QUICK_TX_TTL_MS;
  for (const [id, s] of quickSessions) {
    if (s.createdAt < cutoff) {
      quickSessions.delete(id);
    }
  }
}

function buildQuickTxCommand(name: 'gasto' | 'receita', description: string) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .addStringOption((opt) =>
      opt
        .setName('valor')
        .setDescription('Valor em reais (ex: 45,90)')
        .setRequired(true),
    )
    .addStringOption((opt) =>
      opt
        .setName('descricao')
        .setDescription('Descrição breve do lançamento')
        .setRequired(true)
        .setMaxLength(200),
    )
    .addStringOption((opt) =>
      opt
        .setName('pagamento')
        .setDescription('Meio de pagamento (padrão: PIX)')
        .setRequired(false)
        .addChoices(...PAYMENT_CHOICES),
    )
    .addStringOption((opt) =>
      opt
        .setName('data')
        .setDescription('Data no formato YYYY-MM-DD (padrão: hoje)')
        .setRequired(false),
    );
}

export const slashCommandsData = [
  buildQuickTxCommand('gasto', 'Lançar um gasto rápido no canal PF ou PJ').toJSON(),
  buildQuickTxCommand('receita', 'Lançar uma entrada rápida no canal PF ou PJ').toJSON(),
];

/**
 * Executa os comandos slash /gasto e /receita pedindo seleção de categoria.
 */
export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<void> {
  if (interaction.commandName !== 'gasto' && interaction.commandName !== 'receita') {
    return;
  }

  if (
    !isAuthorizedContext(
      ctx.config,
      interaction.guildId,
      interaction.channelId,
      interaction.user.id,
    )
  ) {
    await interaction.reply({
      content: '⛔ Use este comando apenas nos canais financeiros autorizados (#financas-pf ou #financas-pj).',
      ephemeral: true,
    });
    return;
  }

  const scope = getScopeForChannel(ctx.config, interaction.channelId);
  if (!scope) return;

  const rawValor = interaction.options.getString('valor', true);
  const amountCents = parseBrlToCents(rawValor);
  if (!amountCents) {
    await interaction.reply({
      content: '⚠️ Valor inválido. Exemplo: `45,90` ou `1200`.',
      ephemeral: true,
    });
    return;
  }

  const description = interaction.options.getString('descricao', true).trim();
  const paymentMethod = (interaction.options.getString('pagamento') ?? 'pix') as PaymentMethod;
  const rawDate = interaction.options.getString('data');
  const todayIso = getTodayIsoDate(ctx.config.tz);
  const dateIso = clampToNotFuture(rawDate, todayIso);
  const type: TransactionType = interaction.commandName === 'receita' ? 'income' : 'expense';

  cleanupQuickSessions();

  const categories = await ctx.financeApi.listCategories(scope, type);
  if (categories.length === 0) {
    await interaction.reply({
      content: '⚠️ Nenhuma categoria cadastrada no Finance Tracker para este escopo/tipo.',
      ephemeral: true,
    });
    return;
  }

  const sessionId = randomUUID().slice(0, 8);
  const session: QuickTxSession = {
    id: sessionId,
    userId: interaction.user.id,
    userLabel: getUserLabel(ctx.config, interaction.user.id),
    memberId: getMemberIdForUser(ctx.config, interaction.user.id),
    scope,
    type,
    amountCents,
    description,
    paymentMethod,
    dateIso,
    createdAt: Date.now(),
  };
  quickSessions.set(sessionId, session);

  const scopeLabel = scope === 'business' ? 'PJ' : 'PF';
  const typeLabel = type === 'income' ? 'Receita' : 'Gasto';

  const embed = new EmbedBuilder()
    .setTitle(`📝 Novo ${typeLabel} (${scopeLabel})`)
    .setColor(0x3b82f6)
    .setDescription('Selecione a **categoria** abaixo para concluir o lançamento:')
    .addFields(
      { name: 'Descrição', value: description, inline: true },
      { name: 'Valor', value: formatCentsBrl(amountCents), inline: true },
      { name: 'Meio', value: PAYMENT_LABELS[paymentMethod], inline: true },
      { name: 'Data', value: formatIsoDateBr(dateIso), inline: true },
      { name: 'Autor', value: session.userLabel, inline: true },
    );

  const catSelect = new StringSelectMenuBuilder()
    .setCustomId(`tx:select_cat:${sessionId}`)
    .setPlaceholder('Escolha a categoria...')
    .addOptions(
      categories.slice(0, 25).map((c) => ({
        label: c.name.slice(0, 100),
        value: c.id,
      })),
    );

  const cancelRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`tx:cancel:${sessionId}`)
      .setLabel('Cancelar')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger),
  );

  await interaction.reply({
    embeds: [embed],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(catSelect),
      cancelRow,
    ],
  });
}

/**
 * Trata seleção de categoria ou cancelamento do lançamento rápido (/gasto, /receita).
 */
export async function handleQuickTxInteraction(
  interaction: Interaction,
  ctx: BotContext,
): Promise<boolean> {
  if (!interaction.isStringSelectMenu() && !interaction.isButton()) {
    return false;
  }

  if (!interaction.customId.startsWith('tx:')) {
    return false;
  }

  if (
    !isAuthorizedContext(
      ctx.config,
      interaction.guildId,
      interaction.channelId,
      interaction.user.id,
    )
  ) {
    await interaction.reply({ content: '⛔ Usuário não autorizado neste canal.', ephemeral: true });
    return true;
  }

  const [, action, sessionId] = interaction.customId.split(':');
  if (!action || !sessionId) return true;

  const session = quickSessions.get(sessionId);
  if (!session) {
    await interaction.reply({
      content: '⌛ Esta sessão expirou. Rode o comando novamente.',
      ephemeral: true,
    });
    return true;
  }

  if (action === 'cancel' && interaction.isButton()) {
    quickSessions.delete(sessionId);
    const canceledEmbed = new EmbedBuilder()
      .setTitle('❌ Lançamento cancelado')
      .setColor(0x64748b);
    await interaction.update({ embeds: [canceledEmbed], components: [] });
    return true;
  }

  if (action === 'select_cat' && interaction.isStringSelectMenu()) {
    const categoryId = interaction.values[0];
    if (!categoryId) return true;

    await interaction.deferUpdate();

    await ctx.financeApi.createTransaction({
      type: session.type,
      scope: session.scope,
      amount: session.amountCents,
      description: session.description,
      categoryId,
      paymentMethod: session.paymentMethod,
      memberId: session.memberId,
      transactionDate: `${session.dateIso}T12:00:00.000Z`,
    });

    quickSessions.delete(sessionId);

    const scopeLabel = session.scope === 'business' ? 'PJ' : 'PF';
    const typeLabel = session.type === 'income' ? 'Receita' : 'Gasto';

    const doneEmbed = new EmbedBuilder()
      .setTitle(`✅ ${typeLabel} registrado (${scopeLabel}) — ${session.description}`)
      .setColor(0x10b981)
      .addFields(
        { name: 'Valor', value: formatCentsBrl(session.amountCents), inline: true },
        { name: 'Meio', value: PAYMENT_LABELS[session.paymentMethod], inline: true },
        { name: 'Data', value: formatIsoDateBr(session.dateIso), inline: true },
        { name: 'Autor', value: session.userLabel, inline: true },
      );

    await interaction.editReply({ embeds: [doneEmbed], components: [] });
    return true;
  }

  return true;
}
