import { addDays, parseISO } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { ru } from 'date-fns/locale';
import type { Service, StudioPublic } from './api';

/** Format a UTC instant in the STUDIO timezone (not the visitor's). */
export const fmtTz = (iso: string, tz: string, pattern: string) => formatInTimeZone(parseISO(iso), tz, pattern, { locale: ru });

/** Calendar date strings (YYYY-MM-DD) are timezone-free; add days in UTC. */
export function addDaysIso(day: string, n: number) {
  return addDays(parseISO(`${day}T12:00:00Z`), n).toISOString().slice(0, 10);
}
export function dayParts(day: string) {
  const d = parseISO(`${day}T12:00:00Z`);
  return {
    dow: formatInTimeZone(d, 'UTC', 'EEEEEE', { locale: ru }),
    num: formatInTimeZone(d, 'UTC', 'd'),
    mon: formatInTimeZone(d, 'UTC', 'LLL', { locale: ru }).replace('.', ''),
    long: formatInTimeZone(d, 'UTC', 'EEEE, d MMMM', { locale: ru }),
  };
}

export function fmtDuration(s: Pick<Service, 'duration_min' | 'duration_days'>) {
  if (s.duration_days) return `${s.duration_days} ${plural(s.duration_days, 'рабочий день', 'рабочих дня', 'рабочих дней')}`;
  if (s.duration_min == null) return 'длительность не задана';
  const m = s.duration_min;
  const h = Math.floor(m / 60), r = m % 60;
  if (!h) return `${r} мин`;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}

export function fmtPrice(s: { price_from: number | null; price_note?: string | null }) {
  if (s.price_from != null) return `от ${new Intl.NumberFormat('ru-RU').format(s.price_from)} ₽`;
  return s.price_note || 'Стоимость — после осмотра';
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export function weekHours(hours: StudioPublic['hours']) {
  return WEEKDAYS.map((label, i) => {
    const rows = hours.filter((h) => h.weekday === i + 1);
    if (!rows.length) return { weekday: i + 1, label, text: 'выходной', open: false };
    const first = rows[0].starts, last = rows[rows.length - 1].ends;
    const breaks = rows.slice(1).map((r, j) => `${rows[j].ends}–${r.starts}`);
    return { weekday: i + 1, label, text: `${first}–${last}${breaks.length ? ` (перерыв ${breaks.join(', ')})` : ''}`, open: true, first, last };
  });
}

/** "Пн–Сб 09:00–20:00" style summary from real schedule data. */
export function hoursSummary(hours: StudioPublic['hours']) {
  const w = weekHours(hours);
  const groups: { from: string; to: string; text: string }[] = [];
  for (const d of w) {
    if (!d.open) continue;
    const span = `${d.first}–${d.last}`;
    const g = groups.at(-1);
    if (g && g.text === span && WEEKDAYS.indexOf(g.to) === d.weekday - 2) g.to = d.label;
    else groups.push({ from: d.label, to: d.label, text: span });
  }
  return groups.map((g) => `${g.from === g.to ? g.from : `${g.from}–${g.to}`} ${g.text}`).join(', ');
}

export const isRealPhone = (p: string | null) => !!p && /^\+?[0-9\s()-]{10,20}$/.test(p);
export const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, '')}`;

/** Human name for a messenger link (wa.me, t.me). */
export function messengerName(url: string) {
  if (/wa\.me|whatsapp/i.test(url)) return 'WhatsApp';
  if (/t\.me|telegram/i.test(url)) return 'Telegram';
  return 'мессенджер';
}
