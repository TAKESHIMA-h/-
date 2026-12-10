/**
 * 日付ユーティリティ。
 * 'YYYY-MM-DD' / 'YYYY-MM' 文字列を基本にし、計算は Date.UTC で行う。
 * タイムゾーンや夏時間の影響で日付・月がずれることを防ぐ。
 */
import type { ISODate, MonthKey } from "../types";

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** 端末のローカル日付で今日を返す */
/** 日付と月の切り替えは日本時間（UTC+9、夏時間なし）で判定する */
export const APP_UTC_OFFSET_HOURS = 9;

/** 日本時間での日付（端末のタイムゾーン設定に左右されない） */
export function todayISO(now: Date = new Date()): ISODate {
  const jst = new Date(now.getTime() + APP_UTC_OFFSET_HOURS * 3600 * 1000);
  return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}`;
}

export function parseISO(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
}

function toUTC(date: ISODate): number {
  const { y, m, d } = parseISO(date);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms: number): ISODate {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function isValidISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return fromUTC(toUTC(s)) === s;
}

export function monthOf(date: ISODate): MonthKey {
  return date.slice(0, 7);
}

export function yearOf(dateOrMonth: string): number {
  return Number(dateOrMonth.slice(0, 4));
}

export function monthNumber(month: MonthKey): number {
  return Number(month.slice(5, 7));
}

export function makeMonth(year: number, month: number): MonthKey {
  return `${year}-${pad(month)}`;
}

export function addMonths(month: MonthKey, n: number): MonthKey {
  const y = yearOf(month);
  const m = monthNumber(month) - 1 + n;
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  return makeMonth(ny, nm + 1);
}

export function daysInMonth(month: MonthKey): number {
  const y = yearOf(month);
  const m = monthNumber(month);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function firstDayOf(month: MonthKey): ISODate {
  return `${month}-01`;
}

export function lastDayOf(month: MonthKey): ISODate {
  return `${month}-${pad(daysInMonth(month))}`;
}

export function addDays(date: ISODate, n: number): ISODate {
  return fromUTC(toUTC(date) + n * 86400000);
}

/** b - a の日数 */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b) - toUTC(a)) / 86400000);
}

/** 月の差（b - a） */
export function diffMonths(a: MonthKey, b: MonthKey): number {
  return (yearOf(b) - yearOf(a)) * 12 + (monthNumber(b) - monthNumber(a));
}

/** start〜end（両端含む）の月の配列 */
export function monthRange(start: MonthKey, end: MonthKey): MonthKey[] {
  const n = diffMonths(start, end);
  if (n < 0) return [];
  return Array.from({ length: n + 1 }, (_, i) => addMonths(start, i));
}

export function dayOf(date: ISODate): number {
  return parseISO(date).d;
}

/** 月の dayOfMonth 日（月末を超える場合は月末） */
export function dateInMonth(month: MonthKey, dayOfMonth: number): ISODate {
  const d = Math.min(Math.max(1, Math.floor(dayOfMonth)), daysInMonth(month));
  return `${month}-${pad(d)}`;
}

/** 今日を含めた月末までの残り日数 */
export function daysLeftInMonth(today: ISODate): number {
  return daysInMonth(monthOf(today)) - dayOf(today) + 1;
}

/**
 * from の日から to の日（含まない）までが何か月分か。
 * 月の途中は日割り（その月の日数で割る）で小数になる。
 */
export function monthsBetween(from: ISODate, to: ISODate): number {
  if (diffDays(from, to) <= 0) return 0;
  const fm = monthOf(from);
  const tm = monthOf(to);
  if (fm === tm) return diffDays(from, to) / daysInMonth(fm);
  const firstPart = (daysInMonth(fm) - dayOf(from) + 1) / daysInMonth(fm);
  const fullMonths = diffMonths(fm, tm) - 1;
  const lastPart = (dayOf(to) - 1) / daysInMonth(tm);
  return firstPart + fullMonths + lastPart;
}

export function formatMonthJa(month: MonthKey): string {
  return `${yearOf(month)}年${monthNumber(month)}月`;
}

export function formatDateJa(date: ISODate, withYear = false): string {
  const { y, m, d } = parseISO(date);
  return withYear ? `${y}年${m}月${d}日` : `${m}月${d}日`;
}

/** 曜日（0=日曜〜6=土曜） */
export function weekdayOf(date: ISODate): number {
  return new Date(toUTC(date)).getUTCDay();
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
export function weekdayJa(date: ISODate): string {
  return WEEKDAYS[new Date(toUTC(date)).getUTCDay()];
}
