const PT_BR_CURRENCY = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/**
 * Retorna a data atual no formato YYYY-MM-DD respeitando o fuso horário informado.
 */
export function getTodayIsoDate(timeZone = 'America/Sao_Paulo', now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Extrai YYYY-MM de uma data YYYY-MM-DD.
 */
export function getMonthYear(dateIso: string): string {
  return dateIso.slice(0, 7);
}

/**
 * Garante uma data YYYY-MM-DD válida que nunca seja futura em relação a `todayIso`.
 */
export function clampToNotFuture(
  dateIso: string | null | undefined,
  todayIso: string,
): string {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    return todayIso;
  }
  const parsed = new Date(`${dateIso}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateIso) {
    return todayIso;
  }
  return dateIso > todayIso ? todayIso : dateIso;
}

/**
 * Converte uma string monetária em reais (ex: "189,90", "1.250,50", "R$ 45", "45.90") para centavos inteiros.
 */
export function parseBrlToCents(raw: string): number | null {
  const cleaned = raw
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned || !/^\d+(?:[.,]\d+)*$/.test(cleaned)) {
    return null;
  }

  let normalized = cleaned;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    // Formato misto: o separador mais à direita é o decimal
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const decimals = cleaned.length - lastComma - 1;
    if (decimals === 3 && /^\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const decimals = cleaned.length - lastDot - 1;
    if (decimals === 3 && /^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  const cents = Math.round(value * 100);
  return cents > 0 ? cents : null;
}

/**
 * Formata um inteiro em centavos para moeda brasileira ("R$ 189,90").
 */
export function formatCentsBrl(cents: number): string {
  return PT_BR_CURRENCY.format(cents / 100);
}

/**
 * Normaliza texto removendo acentos, convertendo para minúsculas e colapsando espaços.
 */
export function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formata YYYY-MM-DD para DD/MM/YYYY para exibição amigável no Discord.
 */
export function formatIsoDateBr(dateIso: string): string {
  const [y, m, d] = dateIso.split('-');
  if (!y || !m || !d) return dateIso;
  return `${d}/${m}/${y}`;
}
