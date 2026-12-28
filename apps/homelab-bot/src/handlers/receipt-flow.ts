import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type Interaction,
  type Message,
} from 'discord.js';
import {
  getMemberIdForUser,
  getScopeForChannel,
  getUserLabel,
  isAuthorizedContext,
  type AppConfig,
} from '../config.js';
import {
  collectPendingPayables,
  rankPayableMatches,
  type PendingPayable,
} from '../services/bill-matcher.js';
import type { DockerClient } from '../services/docker-client.js';
import type { FinanceApiClient, FinanceScope } from '../services/finance-api.js';
import { parseReceiptBuffer } from '../services/receipt-parser.js';
import { deleteReceiptFile, saveReceiptFile } from '../services/receipt-storage.js';
import {
  clampToNotFuture,
  formatCentsBrl,
  formatIsoDateBr,
  getMonthYear,
  getTodayIsoDate,
  parseBrlToCents,
} from '../utils/format.js';

export type BotContext = {
  config: AppConfig;
  financeApi: FinanceApiClient;
  dockerClient: DockerClient | null;
};

type ReceiptSession = {
  id: string;
  userId: string;
  userLabel: string;
  memberId: string | null;
  scope: FinanceScope;
  monthYear: string;
  todayIso: string;
  amountCents: number | null;
  paidAtIso: string;
  description: string;
  recipient: string | null;
  relativePath: string;
  absolutePath: string;
  payables: PendingPayable[];
  selectedPayableId: string | null;
  createdAt: number;
};

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);

const sessions = new Map<string, ReceiptSession>();

function cleanupExpiredSessions(): void {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, session] of sessions) {
    if (session.createdAt < cutoff) {
      sessions.delete(id);
    }
  }
}

function isReceiptAttachment(filename: string, contentType?: string | null): boolean {
  const ct = (contentType ?? '').toLowerCase();
  if (ct === 'application/pdf' || ct.startsWith('image/')) {
    return true;
  }
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return false;
  return ALLOWED_EXTENSIONS.has(filename.slice(dot).toLowerCase());
}

function getSelectedPayable(session: ReceiptSession): PendingPayable | null {
  if (!session.selectedPayableId) return null;
  return session.payables.find((p) => p.id === session.selectedPayableId) ?? null;
}

function buildReceiptEmbed(session: ReceiptSession, statusText?: string): EmbedBuilder {
  const scopeLabel = session.scope === 'business' ? 'PJ' : 'PF';
  const selected = getSelectedPayable(session);

  const embed = new EmbedBuilder()
    .setTitle(`🧾 Comprovante recebido (${scopeLabel})`)
    .setColor(selected && session.amountCents ? 0x10b981 : 0xf59e0b)
    .addFields(
      {
        name: 'Valor identificado',
        value: session.amountCents ? formatCentsBrl(session.amountCents) : '⚠️ Não identificado (informe abaixo)',
        inline: true,
      },
      {
        name: 'Data',
        value: formatIsoDateBr(session.paidAtIso),
        inline: true,
      },
      {
        name: 'Autor',
        value: session.userLabel,
        inline: true,
      },
      {
        name: 'Conta sugerida / selecionada',
        value: selected
          ? `**${selected.title}** (${selected.subtitle} · prev. ${formatCentsBrl(selected.expectedAmount)})`
          : 'Nenhuma conta selecionada — escolha na lista ou lance avulso.',
      },
    )
    .setFooter({ text: `Arquivo salvo: ${session.relativePath}` });

  if (session.recipient) {
    embed.addFields({ name: 'Recebedor lido', value: session.recipient, inline: true });
  }
  if (statusText) {
    embed.setDescription(statusText);
  }

  return embed;
}

function buildReceiptComponents(
  session: ReceiptSession,
): ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] {
  const selected = getSelectedPayable(session);
  const canConfirm = Boolean(selected && session.amountCents && session.amountCents > 0);

  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`rcpt:confirm:${session.id}`)
      .setLabel('Confirmar baixa')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success)
      .setDisabled(!canConfirm),
    new ButtonBuilder()
      .setCustomId(`rcpt:edit:${session.id}`)
      .setLabel('Corrigir / Informar valor')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`rcpt:adhoc:${session.id}`)
      .setLabel('Lançar avulso')
      .setEmoji('➕')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`rcpt:cancel:${session.id}`)
      .setLabel('Cancelar')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger),
  );

  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [buttons];

  if (session.payables.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`rcpt:select_bill:${session.id}`)
      .setPlaceholder('Escolher conta fixa ou parcela de dívida...')
      .addOptions(
        session.payables.slice(0, 25).map((p) => ({
          label: `${p.title} (${formatCentsBrl(p.expectedAmount)})`.slice(0, 100),
          description: p.subtitle.slice(0, 100),
          value: p.id,
          default: p.id === session.selectedPayableId,
        })),
      );
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
  }

  return rows;
}

/**
 * Processa mensagens com anexos (PDF/imagem) nos canais financeiros autorizados.
 */
export async function handleReceiptMessage(message: Message, ctx: BotContext): Promise<void> {
  if (message.author.bot) return;
  if (!isAuthorizedContext(ctx.config, message.guildId, message.channelId, message.author.id)) {
    return;
  }

  const scope = getScopeForChannel(ctx.config, message.channelId);
  if (!scope) return;

  const attachment = message.attachments.find((att) =>
    isReceiptAttachment(att.name ?? 'comprovante.jpg', att.contentType),
  );
  if (!attachment) return;

  if (attachment.size > MAX_ATTACHMENT_BYTES) {
    await message.reply('⚠️ Esse arquivo passa de 15 MB. Envie uma imagem/PDF menor.');
    return;
  }

  cleanupExpiredSessions();

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    await message.reply('❌ Não consegui baixar o anexo do Discord. Tente reenviar.');
    return;
  }
  const buffer = Buffer.from(await response.arrayBuffer());

  const originalFilename = attachment.name ?? 'comprovante.jpg';
  const stored = await saveReceiptFile({
    receiptsDir: ctx.config.receiptsDir,
    scope,
    originalFilename,
    contentType: attachment.contentType,
    buffer,
  });

  const caption = message.content.trim() || undefined;
  const parsed = await parseReceiptBuffer({
    buffer,
    filename: originalFilename,
    contentType: attachment.contentType,
    filePath: stored.absolutePath,
    caption,
    tesseractBin: ctx.config.tesseractBin,
  });

  const todayIso = getTodayIsoDate(ctx.config.tz);
  const paidAtIso = clampToNotFuture(parsed.dateIso, todayIso);
  const monthYear = getMonthYear(paidAtIso);

  const [bills, debts] = await Promise.all([
    ctx.financeApi.listRecurringBills(monthYear, scope),
    ctx.financeApi.listDebts(monthYear, scope),
  ]);

  const payables = collectPendingPayables(bills, debts);
  const { ranked, bestMatch } = rankPayableMatches(payables, parsed, caption);

  const sessionId = randomUUID().slice(0, 8);
  const session: ReceiptSession = {
    id: sessionId,
    userId: message.author.id,
    userLabel: getUserLabel(ctx.config, message.author.id),
    memberId: getMemberIdForUser(ctx.config, message.author.id),
    scope,
    monthYear,
    todayIso,
    amountCents: parsed.amountCents ?? bestMatch?.expectedAmount ?? null,
    paidAtIso,
    description:
      caption ||
      parsed.recipient ||
      bestMatch?.title ||
      'Comprovante PIX',
    relativePath: stored.relativePath,
    absolutePath: stored.absolutePath,
    recipient: parsed.recipient,
    payables: ranked.map((r) => r.payable),
    selectedPayableId: bestMatch?.id ?? null,
    createdAt: Date.now(),
  };

  sessions.set(sessionId, session);

  await message.reply({
    embeds: [buildReceiptEmbed(session)],
    components: buildReceiptComponents(session),
  });
}

/**
 * Trata cliques em botões, menus de seleção e modais do fluxo de comprovantes.
 */
export async function handleReceiptInteraction(
  interaction: Interaction,
  ctx: BotContext,
): Promise<boolean> {
  if (
    !interaction.isButton() &&
    !interaction.isStringSelectMenu() &&
    !interaction.isModalSubmit()
  ) {
    return false;
  }

  if (!interaction.customId.startsWith('rcpt:')) {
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

  const parts = interaction.customId.split(':');
  const action = parts[1];
  const sessionId = parts[2];
  if (!action || !sessionId) return true;

  const session = sessions.get(sessionId);
  if (!session) {
    await interaction.reply({
      content: '⌛ Esta sessão expirou. Envie o comprovante novamente.',
      ephemeral: true,
    });
    return true;
  }

  if (action === 'cancel' && interaction.isButton()) {
    sessions.delete(sessionId);
    await deleteReceiptFile(session.absolutePath);
    const canceledEmbed = new EmbedBuilder()
      .setTitle('❌ Comprovante cancelado')
      .setDescription('Operação cancelada e arquivo removido do servidor.')
      .setColor(0x64748b);
    await interaction.update({ embeds: [canceledEmbed], components: [] });
    return true;
  }

  if (action === 'select_bill' && interaction.isStringSelectMenu()) {
    const chosenId = interaction.values[0];
    const payable = session.payables.find((p) => p.id === chosenId) ?? null;
    session.selectedPayableId = payable?.id ?? null;
    if (!session.amountCents && payable) {
      session.amountCents = payable.expectedAmount;
    }
    await interaction.update({
      embeds: [buildReceiptEmbed(session)],
      components: buildReceiptComponents(session),
    });
    return true;
  }

  if (action === 'edit' && interaction.isButton()) {
    const modal = new ModalBuilder()
      .setCustomId(`rcpt:modal:${session.id}`)
      .setTitle('Corrigir dados do comprovante');

    const amountInput = new TextInputBuilder()
      .setCustomId('valor')
      .setLabel('Valor pago (em R$, ex: 189,90)')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setValue(session.amountCents ? (session.amountCents / 100).toFixed(2).replace('.', ',') : '');

    const dateInput = new TextInputBuilder()
      .setCustomId('data')
      .setLabel('Data do pagamento (YYYY-MM-DD)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(session.paidAtIso);

    const descInput = new TextInputBuilder()
      .setCustomId('descricao')
      .setLabel('Descrição (opcional / para lançamento avulso)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(session.description.slice(0, 100));

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(amountInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(dateInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(descInput),
    );

    await interaction.showModal(modal);
    return true;
  }

  if (action === 'modal' && interaction.isModalSubmit()) {
    const rawAmount = interaction.fields.getTextInputValue('valor');
    const parsedCents = parseBrlToCents(rawAmount);
    if (!parsedCents) {
      await interaction.reply({
        content: '⚠️ Valor inválido. Informe algo como `189,90` ou `45.50`.',
        ephemeral: true,
      });
      return true;
    }

    const rawDate = interaction.fields.getTextInputValue('data').trim();
    const rawDesc = interaction.fields.getTextInputValue('descricao').trim();

    session.amountCents = parsedCents;
    session.paidAtIso = clampToNotFuture(rawDate, session.todayIso);
    session.monthYear = getMonthYear(session.paidAtIso);
    if (rawDesc) {
      session.description = rawDesc;
    }

    const { ranked, bestMatch } = rankPayableMatches(
      session.payables,
      {
        amountCents: session.amountCents,
        recipient: session.recipient,
        rawTextPreview: session.description,
      },
      session.description,
    );
    session.payables = ranked.map((r) => r.payable);
    if (!session.selectedPayableId && bestMatch) {
      session.selectedPayableId = bestMatch.id;
    }

    await interaction.deferUpdate();
    await interaction.editReply({
      embeds: [buildReceiptEmbed(session, '✏️ Dados atualizados.')],
      components: buildReceiptComponents(session),
    });
    return true;
  }

  if (action === 'confirm' && interaction.isButton()) {
    const selected = getSelectedPayable(session);
    if (!selected || !session.amountCents) {
      await interaction.reply({
        content: '⚠️ Selecione uma conta e informe um valor válido antes de confirmar.',
        ephemeral: true,
      });
      return true;
    }

    await interaction.deferUpdate();

    if (selected.kind === 'recurring_bill') {
      await ctx.financeApi.payRecurringBill(selected.id, {
        actualAmount: session.amountCents,
        paymentMethod: 'pix',
        memberId: session.memberId,
        monthYear: session.monthYear,
        paidAt: session.paidAtIso,
      });
    } else {
      await ctx.financeApi.payDebt(selected.id, {
        monthYear: session.monthYear,
        actualAmount: session.amountCents,
        paymentMethod: 'pix',
        memberId: session.memberId,
        paidAt: session.paidAtIso,
      });
    }

    sessions.delete(sessionId);

    const doneEmbed = new EmbedBuilder()
      .setTitle(`✅ Baixa confirmada — ${selected.title}`)
      .setColor(0x10b981)
      .addFields(
        { name: 'Valor pago', value: formatCentsBrl(session.amountCents), inline: true },
        { name: 'Data', value: formatIsoDateBr(session.paidAtIso), inline: true },
        { name: 'Quitado por', value: session.userLabel, inline: true },
      )
      .setFooter({ text: `Comprovante arquivado em: ${session.relativePath}` });

    await interaction.editReply({ embeds: [doneEmbed], components: [] });
    return true;
  }

  if (action === 'adhoc' && interaction.isButton()) {
    if (!session.amountCents) {
      await interaction.reply({
        content: '⚠️ Clique em **Corrigir / Informar valor** antes de lançar avulso.',
        ephemeral: true,
      });
      return true;
    }

    const categories = await ctx.financeApi.listCategories(session.scope, 'expense');
    if (categories.length === 0) {
      await interaction.reply({
        content: '⚠️ Nenhuma categoria de despesa encontrada para este escopo.',
        ephemeral: true,
      });
      return true;
    }

    const catSelect = new StringSelectMenuBuilder()
      .setCustomId(`rcpt:select_cat:${session.id}`)
      .setPlaceholder('Escolha a categoria do gasto avulso...')
      .addOptions(
        categories.slice(0, 25).map((cat) => ({
          label: cat.name.slice(0, 100),
          value: cat.id,
        })),
      );

    const cancelRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`rcpt:cancel:${session.id}`)
        .setLabel('Cancelar')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Danger),
    );

    await interaction.update({
      embeds: [
        buildReceiptEmbed(
          session,
          `➕ Escolha a categoria para lançar **${session.description}** (${formatCentsBrl(session.amountCents)}) como gasto avulso:`,
        ),
      ],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(catSelect),
        cancelRow,
      ],
    });
    return true;
  }

  if (action === 'select_cat' && interaction.isStringSelectMenu()) {
    const categoryId = interaction.values[0];
    if (!categoryId || !session.amountCents) return true;

    await interaction.deferUpdate();

    await ctx.financeApi.createTransaction({
      type: 'expense',
      scope: session.scope,
      amount: session.amountCents,
      description: session.description,
      categoryId,
      paymentMethod: 'pix',
      memberId: session.memberId,
      transactionDate: `${session.paidAtIso}T12:00:00.000Z`,
    });

    sessions.delete(sessionId);

    const doneEmbed = new EmbedBuilder()
      .setTitle(`✅ Gasto avulso lançado — ${session.description}`)
      .setColor(0x10b981)
      .addFields(
        { name: 'Valor', value: formatCentsBrl(session.amountCents), inline: true },
        { name: 'Data', value: formatIsoDateBr(session.paidAtIso), inline: true },
        { name: 'Autor', value: session.userLabel, inline: true },
      )
      .setFooter({ text: `Comprovante arquivado em: ${session.relativePath}` });

    await interaction.editReply({ embeds: [doneEmbed], components: [] });
    return true;
  }

  return true;
}
