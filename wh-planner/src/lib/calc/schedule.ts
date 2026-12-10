/**
 * 予定の自動作成：固定収支・サブスク・カレンダーの予定から、予定の収入・支出（status: "planned"）を作る。
 *
 * - どの予定も「元になったもの × 日付（月）」で決まる ID を持つ。何度作り直しても重複しない。
 *     固定収支（月単位）  fx-{固定収支ID}-{YYYY-MM}   ← v2 までの固定費と同じ ID
 *     固定収支（日・週単位）fx-{固定収支ID}-{YYYY-MM-DD}
 *     サブスク            sb-{サブスクID}-{YYYY-MM-DD}
 *     カレンダー          cal-{ルールID}-{支払日}   ← 同じ支払日の勤務はまとめて1件（給与振込と照合しやすい）
 * - 予定を確定（実績に）するときは同じレコードを confirmed にする。予定額は plannedAmount に残る。
 * - ユーザーが取り消した予定（論理削除）は作り直さない。
 * - 元の設定が変わったら、まだ確定していない予定だけを直す。確定済みの記録は変えない。
 */
import type {
  AppData,
  CalendarEvent,
  CalendarOverride,
  CalendarRule,
  FixedCost,
  ISODate,
  MonthKey,
  PaydaySetting,
  Settings,
  Subscription,
  Timestamp,
  Transaction,
} from "../types";
import { normalizeRecurring } from "../defaults";
import { DEFAULT_KIND_BY_SOURCE } from "../constants";
import {
  addDays,
  addMonths,
  dateInMonth,
  dayOf,
  diffDays,
  diffMonths,
  firstDayOf,
  lastDayOf,
  monthOf,
  todayISO,
  weekdayJa,
  weekdayOf,
} from "./dates";

// ---------------------------------------------------------------- 固定収支

export interface Occurrence {
  id: string;
  date: ISODate;
  period: MonthKey;
}

/** 月単位でくり返すときの間隔（か月）。日・週単位なら null */
function monthStep(fc: ReturnType<typeof normalizeRecurring>): number | null {
  switch (fc.frequency) {
    case "monthly":
      return 1;
    case "bimonthly":
      return 2;
    case "yearly":
      return 12;
    case "custom":
      if (fc.intervalUnit === "month") return fc.interval;
      if (fc.intervalUnit === "year") return fc.interval * 12;
      return null;
    default:
      return null;
  }
}

function dayStep(fc: ReturnType<typeof normalizeRecurring>): number {
  if (fc.frequency === "daily") return 1;
  if (fc.frequency === "weekly") return 7;
  return fc.intervalUnit === "week" ? fc.interval * 7 : fc.interval;
}

/** 固定収支の from〜to（両端含む）の発生日 */
export function recurringOccurrences(item: FixedCost, from: ISODate, to: ISODate): Occurrence[] {
  if (item.deletedAt !== null || !item.active) return [];
  const fc = normalizeRecurring(item);
  const startDate = fc.startDate ?? firstDayOf(fc.startMonth);
  const endDate = fc.endDate ?? (fc.endMonth ? lastDayOf(fc.endMonth) : null);
  const lo = startDate > from ? startDate : from;
  const hi = endDate && endDate < to ? endDate : to;
  if (lo > hi) return [];
  const out: Occurrence[] = [];
  const step = monthStep(fc);
  if (step !== null) {
    const anchor = fc.startDate ? monthOf(fc.startDate) : fc.startMonth;
    // 範囲の手前まで一気に進める
    const skip = Math.max(0, Math.floor(diffMonths(anchor, monthOf(lo)) / step));
    for (let m = addMonths(anchor, skip * step); m <= monthOf(hi); m = addMonths(m, step)) {
      const date = dateInMonth(m, fc.dayOfMonth);
      if (date < lo || date > hi) continue;
      out.push({ id: `fx-${fc.id}-${m}`, date, period: m });
    }
    return out;
  }
  const stepDays = Math.max(1, dayStep(fc));
  const anchor = startDate;
  const k0 = Math.max(0, Math.ceil(diffDays(anchor, lo) / stepDays));
  for (let d = addDays(anchor, k0 * stepDays); d <= hi; d = addDays(d, stepDays)) {
    out.push({ id: `fx-${fc.id}-${d}`, date: d, period: monthOf(d) });
  }
  return out;
}

export function buildRecurringTx(item: FixedCost, occ: Occurrence, now: Timestamp): Transaction {
  const fc = normalizeRecurring(item);
  const income = fc.type === "income";
  const source = income ? (fc.incomeSource ?? "other") : null;
  return {
    id: occ.id,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    type: income ? "income" : "expense",
    status: "planned",
    date: occ.date,
    amount: fc.amount,
    accountId: fc.accountId,
    toAccountId: null,
    incomeSource: source,
    incomeKind: income ? (fc.incomeKind ?? DEFAULT_KIND_BY_SOURCE[source!]) : null,
    hours: null,
    withheld: null,
    category: income ? null : fc.category,
    businessSource: null,
    fixedCostId: fc.id,
    period: occ.period,
    memo: fc.name,
    plannedAmount: fc.amount,
    plannedDate: occ.date,
  };
}

// ---------------------------------------------------------------- サブスク

/** サブスクの from〜to の引き落とし日 */
export function subscriptionCharges(sub: Subscription, from: ISODate, to: ISODate): Occurrence[] {
  if (sub.deletedAt !== null) return [];
  const step = sub.billing === "yearly" ? 12 : 1;
  const anchorMonth = monthOf(sub.nextRenewalDate);
  const anchorDay = dayOf(sub.nextRenewalDate);
  // 次回更新日より前の引き落としは履歴（手入力・CSV取り込みで記録済み）として作らない
  let lo = sub.startDate > from ? sub.startDate : from;
  if (sub.nextRenewalDate > lo) lo = sub.nextRenewalDate;
  let hi = to;
  // 自動更新しない契約は次回更新日で終わる。解約したら解約日以降は引き落とさない
  if (!sub.autoRenew) hi = minDate(hi, addDays(sub.nextRenewalDate, -1));
  if (sub.status === "cancelled" && sub.cancelledAt) hi = minDate(hi, addDays(sub.cancelledAt, -1));
  if (lo > hi) return [];
  const out: Occurrence[] = [];
  const k0 = Math.floor(diffMonths(anchorMonth, monthOf(lo)) / step) - 1;
  for (let k = k0; ; k++) {
    const m = addMonths(anchorMonth, k * step);
    if (m > monthOf(hi)) break;
    const date = dateInMonth(m, anchorDay);
    if (date < lo || date > hi) continue;
    out.push({ id: `sb-${sub.id}-${date}`, date, period: m });
  }
  return out;
}

const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b);

export function buildSubscriptionTx(sub: Subscription, occ: Occurrence, now: Timestamp): Transaction {
  return {
    id: occ.id,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    type: "expense",
    status: "planned",
    date: occ.date,
    amount: sub.price,
    accountId: sub.accountId,
    toAccountId: null,
    incomeSource: null,
    incomeKind: null,
    hours: null,
    withheld: null,
    category: sub.category,
    businessSource: null,
    fixedCostId: null,
    period: occ.period,
    memo: `${sub.name}（${sub.billing === "yearly" ? "年額" : "月額"}）`,
    subscriptionId: sub.id,
    dailyBudgetKey: sub.budgetMode === "social" ? "social" : "none",
    plannedAmount: sub.price,
    plannedDate: occ.date,
  };
}

/** 年額は月額に換算（参考値。実際の引き落としは年1回） */
export function monthlyEquivalent(sub: Pick<Subscription, "price" | "billing">): number {
  return sub.billing === "yearly" ? Math.round(sub.price / 12) : sub.price;
}

// ---------------------------------------------------------------- カレンダー

/** 予定名の比較用（全角・半角、大文字・小文字の違いを無視） */
export function normalizeTitle(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function ruleMatches(rule: CalendarRule, event: Pick<CalendarEvent, "summary" | "calendarId">): boolean {
  if (rule.deletedAt !== null || !rule.enabled) return false;
  if (rule.calendarIds.length > 0 && !rule.calendarIds.includes(event.calendarId)) return false;
  const title = normalizeTitle(event.summary);
  const pattern = normalizeTitle(rule.pattern);
  if (!pattern) return false;
  return rule.match === "exact" ? title === pattern : title.includes(pattern);
}

/** 予定に当てはまる最優先のルール（同じ予定を複数のルールで数えない） */
export function matchRule(event: Pick<CalendarEvent, "summary" | "calendarId">, rules: CalendarRule[]): CalendarRule | null {
  let best: CalendarRule | null = null;
  for (const r of rules) {
    if (!ruleMatches(r, event)) continue;
    if (!best || r.priority < best.priority || (r.priority === best.priority && r.createdAt < best.createdAt)) best = r;
  }
  return best;
}

/** 予定の日付（日本時間） */
export function eventWorkDate(e: Pick<CalendarEvent, "allDay" | "startDate" | "start">): ISODate {
  if (e.allDay || !e.start) return e.startDate;
  return todayISO(new Date(e.start));
}

/** 予定の長さ（時間）。終日の予定はルールの勤務時間 */
export function eventHours(e: Pick<CalendarEvent, "allDay" | "start" | "end">, rule: Pick<CalendarRule, "allDayHours">): number {
  if (e.allDay || !e.start || !e.end) return rule.allDayHours;
  const h = (new Date(e.end).getTime() - new Date(e.start).getTime()) / 3600000;
  return Number.isFinite(h) && h > 0 ? h : 0;
}

export interface EventAmount {
  /** 計算できない（時給・金額が未設定）ときは null */
  amount: number | null;
  /** 給与の対象になる時間（時給制のみ） */
  paidHours: number | null;
  reason: "fixed" | "hourly" | "manual" | "override" | "missing";
}

export function eventAmount(e: CalendarEvent, rule: CalendarRule, override?: CalendarOverride | null): EventAmount {
  if (override && override.amount !== null && override.amount >= 0) {
    return { amount: Math.round(override.amount), paidHours: null, reason: "override" };
  }
  if (rule.amountMode === "fixed") {
    return rule.fixedAmount > 0 ? { amount: rule.fixedAmount, paidHours: null, reason: "fixed" } : { amount: null, paidHours: null, reason: "missing" };
  }
  if (rule.amountMode === "hourly") {
    const paidHours = Math.max(0, eventHours(e, rule) - rule.unpaidBreakMinutes / 60);
    if (rule.hourlyRate <= 0) return { amount: null, paidHours, reason: "missing" };
    return { amount: Math.round(paidHours * rule.hourlyRate), paidHours, reason: "hourly" };
  }
  return { amount: null, paidHours: null, reason: "missing" };
}

/** 勤務日から支払日を求める */
export function payDateFor(workDate: ISODate, payday: PaydaySetting): ISODate {
  if (payday.mode === "same_day") return workDate;
  if (payday.mode === "weekly") {
    const diff = (payday.weekday - weekdayOf(workDate) + 7) % 7 || 7;
    return addDays(workDate, diff);
  }
  const m = monthOf(workDate);
  const closing = payday.closingDay;
  const periodMonth = closing <= 0 || dayOf(workDate) <= closing ? m : addMonths(m, 1);
  return dateInMonth(addMonths(periodMonth, Math.max(0, payday.monthOffset)), payday.payDay);
}

export interface CalendarItem {
  event: CalendarEvent;
  rule: CalendarRule;
  workDate: ISODate;
  payDate: ISODate;
  amount: EventAmount;
  excluded: boolean;
}

/** 連携中のカレンダーの予定に、ルールを当てはめた結果（当てはまらない予定は含めない） */
export function calendarItems(
  data: Pick<AppData, "calendarEvents" | "calendarRules" | "calendarOverrides"> & { settings: Pick<Settings, "google"> },
): CalendarItem[] {
  const selected = new Set(data.settings.google.calendars.filter((c) => c.selected).map((c) => c.id));
  const overrides = new Map(data.calendarOverrides.map((o) => [o.id, o]));
  const out: CalendarItem[] = [];
  for (const e of data.calendarEvents) {
    if (!selected.has(e.calendarId)) continue;
    const rule = matchRule(e, data.calendarRules);
    if (!rule) continue;
    const o = overrides.get(e.id);
    const workDate = eventWorkDate(e);
    out.push({ event: e, rule, workDate, payDate: payDateFor(workDate, rule.payday), amount: eventAmount(e, rule, o), excluded: !!o?.excluded });
  }
  return out.sort((a, b) => a.workDate.localeCompare(b.workDate) || a.event.summary.localeCompare(b.event.summary));
}

export function calendarPlannedId(ruleId: string, payDate: ISODate): string {
  return `cal-${ruleId}-${payDate}`;
}

const shortDate = (d: ISODate) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 同じルール・同じ支払日の予定をまとめて、予定の収入・支出にする */
export function buildCalendarTxs(items: CalendarItem[], fallbackAccountId: string, now: Timestamp): Transaction[] {
  const groups = new Map<string, CalendarItem[]>();
  for (const it of items) {
    if (it.excluded || it.amount.amount === null || it.amount.amount <= 0) continue;
    const id = calendarPlannedId(it.rule.id, it.payDate);
    const g = groups.get(id);
    if (g) g.push(it);
    else groups.set(id, [it]);
  }
  const out: Transaction[] = [];
  for (const [id, g] of groups) {
    const rule = g[0].rule;
    const payDate = g[0].payDate;
    const amount = g.reduce((s, it) => s + (it.amount.amount ?? 0), 0);
    const hours = g.reduce((s, it) => s + (it.amount.paidHours ?? 0), 0);
    const income = rule.type === "income";
    const source = income ? (rule.incomeSource ?? "other") : null;
    const dates = [...new Set(g.map((it) => it.workDate))];
    const when = dates.length === 1 && dates[0] === payDate ? "" : `（${dates.map(shortDate).join("・")}${income ? "勤務分" : "の予定"}）`;
    out.push({
      id,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      type: income ? "income" : "expense",
      status: "planned",
      date: payDate,
      amount,
      accountId: rule.accountId ?? fallbackAccountId,
      toAccountId: null,
      incomeSource: source,
      incomeKind: income ? (rule.incomeKind ?? DEFAULT_KIND_BY_SOURCE[source!]) : null,
      hours: income && hours > 0 ? Math.round(hours * 100) / 100 : null,
      withheld: null,
      category: income ? null : (rule.category ?? "other"),
      businessSource: null,
      fixedCostId: null,
      period: monthOf(payDate),
      memo: `${rule.name}${g.length > 1 ? ` ${g.length}回` : ""}${when}`,
      calendarRuleId: rule.id,
      calendarEventIds: g.map((it) => it.event.id).sort(),
      plannedAmount: amount,
      plannedDate: payDate,
    });
  }
  return out;
}

// ---------------------------------------------------------------- まとめて作る・同期する

export interface ScheduleWindow {
  from: ISODate;
  to: ISODate;
}

/** 予定を作る期間：記録を始めた月の1日〜（今月＋12か月、目標期間の終わり、渡航月のうち最も遅い月。最長24か月先）の月末 */
export function scheduleWindow(settings: Pick<Settings, "setupDate" | "goal"> & Partial<Pick<Settings, "departureDate">>, today: ISODate): ScheduleWindow | null {
  if (!settings.setupDate) return null;
  const cur = monthOf(today);
  let end = addMonths(cur, 12);
  if (settings.goal.endMonth > end) end = settings.goal.endMonth;
  if (settings.departureDate && monthOf(settings.departureDate) > end) end = monthOf(settings.departureDate);
  if (end > addMonths(cur, 24)) end = addMonths(cur, 24);
  return { from: firstDayOf(monthOf(settings.setupDate)), to: lastDayOf(end) };
}

/** あるべき予定の一覧 */
export function desiredPlanned(data: Omit<AppData, "funds">, window: ScheduleWindow, now: Timestamp): Transaction[] {
  const out: Transaction[] = [];
  for (const fc of data.fixedCosts) {
    for (const occ of recurringOccurrences(fc, window.from, window.to)) out.push(buildRecurringTx(fc, occ, now));
  }
  // サブスク・カレンダーは記録を始めた日から
  const from = data.settings.setupDate && data.settings.setupDate > window.from ? data.settings.setupDate : window.from;
  for (const sub of data.subscriptions) {
    for (const occ of subscriptionCharges(sub, from, window.to)) out.push(buildSubscriptionTx(sub, occ, now));
  }
  const fallback =
    data.accounts.find((a) => a.deletedAt === null && !a.archived && a.kind === "bank_main")?.id ??
    data.accounts.find((a) => a.deletedAt === null && !a.archived)?.id ??
    "";
  const items = calendarItems(data).filter((it) => it.payDate >= from && it.payDate <= window.to);
  out.push(...buildCalendarTxs(items, fallback, now));
  return out.filter((t) => t.amount > 0);
}

const SYNCED_FIELDS = [
  "type",
  "date",
  "amount",
  "accountId",
  "incomeSource",
  "incomeKind",
  "hours",
  "category",
  "memo",
  "period",
  "calendarEventIds",
  "dailyBudgetKey",
] as const;

function differs(a: Transaction, b: Transaction): boolean {
  return SYNCED_FIELDS.some((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null));
}

type AutoSource = { autoConfirm?: boolean; autoConfirmFrom?: ISODate | null; createdAt: Timestamp; deletedAt: Timestamp | null };

/**
 * 予定日が来たら予定額のまま確定する設定なら、自動で確定してよい最初の日を返す（設定がなければ null）。
 * 自動確定を有効にする前の予定は、勝手に確定せず確認待ちに残す。
 */
function autoConfirmSince(t: Transaction, data: Pick<AppData, "fixedCosts" | "subscriptions" | "calendarRules">): ISODate | null {
  let src: AutoSource | undefined;
  if (t.fixedCostId) src = data.fixedCosts.find((f) => f.id === t.fixedCostId);
  else if (t.subscriptionId) src = data.subscriptions.find((s) => s.id === t.subscriptionId);
  else if (t.calendarRuleId) src = data.calendarRules.find((r) => r.id === t.calendarRuleId);
  if (!src || src.deletedAt !== null || !src.autoConfirm) return null;
  return src.autoConfirmFrom ?? todayISO(new Date(src.createdAt));
}

/**
 * 今の記録とあるべき予定を比べ、書き込む必要のあるレコードだけを返す。
 * - 新しい予定を追加し、未確定の予定は元の設定に合わせて直す
 * - 元がなくなった未確定の予定を取り消す（固定収支・サブスクは今月以降、カレンダーは日付に関係なく）
 * - 自動確定の設定がある予定は、予定日（記録開始日以降）が来たら確定する
 */
export function planScheduleChanges(
  data: Omit<AppData, "funds">,
  today: ISODate,
  now: Timestamp,
): Transaction[] {
  const window = scheduleWindow(data.settings, today);
  if (!window) return [];
  const desired = desiredPlanned(data, window, now);
  const existing = new Map(data.transactions.map((t) => [t.id, t]));
  const desiredIds = new Set(desired.map((t) => t.id));
  const changes = new Map<string, Transaction>();
  const monthStart = firstDayOf(monthOf(today));

  // 固定収支・サブスクの過去の月の予定（確認待ち）は、そのときの金額のまま残す。
  // カレンダーの予定は勤務の記録そのものなので、日付に関係なく予定に合わせる。
  const editable = (t: Transaction) => !!t.calendarRuleId || (t.date >= monthStart && (t.period ?? monthOf(t.date)) >= monthOf(today));
  for (const d of desired) {
    const e = existing.get(d.id);
    if (!e) changes.set(d.id, d);
    else if (e.deletedAt === null && e.status === "planned" && !e.userEdited && editable(e) && differs(e, d)) {
      changes.set(d.id, { ...e, ...pick(d), plannedAmount: d.amount, plannedDate: d.date, updatedAt: now });
    }
  }
  for (const e of data.transactions) {
    if (e.deletedAt !== null || e.status !== "planned" || desiredIds.has(e.id)) continue;
    if (!e.fixedCostId && !e.subscriptionId && !e.calendarRuleId) continue;
    if (editable(e) && e.date <= window.to) changes.set(e.id, { ...e, deletedAt: now, updatedAt: now });
  }
  // 自動確定
  const setup = data.settings.setupDate ?? today;
  const candidates = [...data.transactions.filter((t) => !changes.has(t.id)), ...changes.values()];
  for (const t of candidates) {
    if (t.deletedAt !== null || t.status !== "planned" || t.holdAutoConfirm || t.date > today || t.date < setup) continue;
    const since = autoConfirmSince(t, data);
    if (since === null || t.date < since) continue;
    changes.set(t.id, { ...t, status: "confirmed", autoConfirmed: true, updatedAt: now });
  }
  return [...changes.values()];
}

function pick(t: Transaction): Partial<Transaction> {
  return Object.fromEntries(SYNCED_FIELDS.map((k) => [k, t[k] ?? null])) as Partial<Transaction>;
}

// ---------------------------------------------------------------- 表示用

/** 次の予定日（today を含む。なければ null） */
export function nextRecurringDate(fc: FixedCost, today: ISODate): ISODate | null {
  return recurringOccurrences(fc, today, addDays(today, 800))[0]?.date ?? null;
}

/** 次の引き落とし日（today を含む。なければ null） */
export function nextSubscriptionCharge(sub: Subscription, today: ISODate): ISODate | null {
  return subscriptionCharges(sub, today, addDays(today, 800))[0]?.date ?? null;
}

/** くり返しの説明（例: 毎月25日・2か月ごと（10日）・毎週月曜日・毎年4月1日） */
export function recurrenceText(item: FixedCost): string {
  const fc = normalizeRecurring(item);
  const wd = fc.startDate ? `${weekdayJa(fc.startDate)}曜日` : "";
  switch (fc.frequency) {
    case "daily":
      return "毎日";
    case "weekly":
      return `毎週${wd}`;
    case "monthly":
      return `毎月${fc.dayOfMonth}日`;
    case "bimonthly":
      return `2か月ごと（${fc.dayOfMonth}日）`;
    case "yearly":
      return `毎年${Number((fc.startDate ? monthOf(fc.startDate) : fc.startMonth).slice(5))}月${fc.dayOfMonth}日`;
    case "custom": {
      const unit = { day: "日", week: "週間", month: "か月", year: "年" }[fc.intervalUnit];
      const at = fc.intervalUnit === "week" ? `（${wd}）` : fc.intervalUnit === "month" || fc.intervalUnit === "year" ? `（${fc.dayOfMonth}日）` : "";
      return `${fc.interval}${unit}ごと${at}`;
    }
  }
}

/** 1か月あたりに直した金額（参考） */
export function recurringMonthlyEquivalent(item: FixedCost): number {
  const fc = normalizeRecurring(item);
  const perYear = (() => {
    switch (fc.frequency) {
      case "daily":
        return 365;
      case "weekly":
        return 52;
      case "monthly":
        return 12;
      case "bimonthly":
        return 6;
      case "yearly":
        return 1;
      case "custom":
        return { day: 365, week: 52, month: 12, year: 1 }[fc.intervalUnit] / fc.interval;
    }
  })();
  return Math.round((fc.amount * perYear) / 12);
}
