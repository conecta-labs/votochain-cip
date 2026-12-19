const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('es-PE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const DATE_FORMATTER = new Intl.DateTimeFormat('es-PE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const NUMBER_FORMATTER = new Intl.NumberFormat('es-PE');

export function shortenHex(value: string | null | undefined, start = 10, end = 6): string {
  if (!value) return '—';
  if (value.length <= start + end + 1) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export function formatDateTime(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return DATE_TIME_FORMATTER.format(date);
}

export function formatDate(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return DATE_FORMATTER.format(date);
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  return NUMBER_FORMATTER.format(value);
}

export function formatPercent(part: number, total: number, decimals = 1): string {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return '0%';
  const value = (part / total) * 100;
  return `${value.toFixed(decimals).replace(/\.0$/, '')}%`;
}

export function optionNumberLabel(option: { number: number } | null | undefined): string {
  if (!option || !Number.isFinite(option.number) || option.number <= 0) return 'Voto en blanco';
  return `Lista N.° ${option.number}`;
}

export function ordinalLabel(number: number | null): string {
  if (number === null || !Number.isFinite(number) || number <= 0) return 'Voto en blanco';
  return `Lista N.° ${number}`;
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return email;
  const visible = user.slice(0, 2);
  return `${visible}${'•'.repeat(Math.max(2, Math.min(6, user.length - 2)))}@${domain}`;
}
