/**
 * 食費・交際費の日次予算と繰り越し。
 *
 * その月の d 日までに付与した予算の累計を A(d)、d 日までの支出の累計を S(d) とすると、
 *   今日の使用可能額 ＝ 前日までの繰越額 ＋ 今日の基本予算 ＝ A(今日) − S(昨日)
 *   翌日への繰越額   ＝ 今日の使用可能額 − 今日の支出     ＝ A(今日) − S(今日)
 * になる。記録から毎回計算し直すので、アプリを開かなかった日があっても、
 * 過去の支出を編集・削除しても、繰越額は常に正しい値になる。
 *
 * - 毎月1日に A と S を 0 から数え直す（前月の余り・超過は翌月の日次予算に持ち越さない）。
 *   実際に残ったお金・使いすぎたお金は、収入−支出で計算する貯金額にそのまま表れる。
 * - 食費は1日あたりの額を付与し、月間予算を超えたら付与を止める（例：31日の月の31日目は0円）。
 * - 交際費は月間予算を日数で割る。端数は累計で切り捨てて求めるので、月の合計は必ず月間予算と一致する。
 * - 記録を始めた月は、記録開始日から数える（それより前の支出・予算は含めない）。
 * - 食費と交際費は別々に計算し、余った予算を互いに移さない。
 */
import type { DailyBudgetConfig, DailyBudgetKey, ExpenseCategory, ISODate, MonthKey, Settings, Transaction } from "../types";
import { DAILY_BUDGET_KEYS } from "../types";
import { DEFAULT_DAILY_BUDGETS } from "../constants";
import { dateInMonth, dayOf, daysInMonth, monthOf } from "./dates";
import { isLivingExpense } from "./ledger";

type DailySettings = Pick<Settings, "setupDate" | "excludedFromLivingBudget"> & Partial<Pick<Settings, "dailyBudgets">>;

/** 設定が古い（日次予算の項目がない）場合も初期値で計算できるようにする */
export function dailyBudgetsOf(settings: Partial<Pick<Settings, "dailyBudgets">>): Record<DailyBudgetKey, DailyBudgetConfig> {
  return settings.dailyBudgets ?? DEFAULT_DAILY_BUDGETS;
}

/** カテゴリーがどの日次予算で管理されているか（どれにも入らなければ null） */
export function dailyBudgetKeyOf(
  settings: Partial<Pick<Settings, "dailyBudgets">>,
  category: ExpenseCategory | null | undefined,
): DailyBudgetKey | null {
  if (!category) return null;
  const cfg = dailyBudgetsOf(settings);
  for (const k of DAILY_BUDGET_KEYS) if (cfg[k].categories.includes(category)) return k;
  return null;
}

/**
 * 取引がどの日次予算に入るか。取引ごとの指定（サブスクを交際費・その他に含める／含めない）を優先し、
 * なければカテゴリーで決める。
 */
export function txDailyBudgetKey(
  t: Pick<Transaction, "category" | "dailyBudgetKey">,
  settings: Partial<Pick<Settings, "dailyBudgets">>,
): DailyBudgetKey | null {
  if (t.dailyBudgetKey === "none") return null;
  if (t.dailyBudgetKey) return t.dailyBudgetKey;
  return dailyBudgetKeyOf(settings, t.category);
}

/** その月の1日〜d日に付与する予算の累計（d は 0〜月の日数） */
export function allottedThrough(cfg: Pick<DailyBudgetConfig, "dailyAmount" | "monthlyAmount">, month: MonthKey, day: number): number {
  const dim = daysInMonth(month);
  const d = Math.max(0, Math.min(dim, Math.floor(day)));
  const daily = Math.max(0, Math.floor(cfg.dailyAmount));
  const monthly = Math.max(0, Math.floor(cfg.monthlyAmount));
  if (daily > 0) return monthly > 0 ? Math.min(monthly, daily * d) : daily * d;
  return Math.floor((monthly * d) / dim);
}

/** その月の d 日の基本予算 */
export function baseBudgetOn(cfg: Pick<DailyBudgetConfig, "dailyAmount" | "monthlyAmount">, month: MonthKey, day: number): number {
  return allottedThrough(cfg, month, day) - allottedThrough(cfg, month, day - 1);
}

/** その月に付与する予算の合計 */
export function monthlyAllotment(cfg: Pick<DailyBudgetConfig, "dailyAmount" | "monthlyAmount">, month: MonthKey): number {
  return allottedThrough(cfg, month, daysInMonth(month));
}

/** 日次予算の対象になる支出か（確定済み・生活予算の対象・このカテゴリー） */
export function countsForDailyBudget(t: Transaction, key: DailyBudgetKey, settings: DailySettings): boolean {
  return (
    t.deletedAt === null &&
    t.type === "expense" &&
    t.status === "confirmed" &&
    isLivingExpense(t, settings) &&
    txDailyBudgetKey(t, settings) === key
  );
}

export interface DailyBudgetDay {
  date: ISODate;
  /** その日の基本予算 */
  base: number;
  /** 前日までの繰越額（マイナスは使いすぎ） */
  carryIn: number;
  /** その日の使用可能額 ＝ 繰越 ＋ 基本予算 */
  available: number;
  spent: number;
  /** 翌日への繰越額 ＝ 使用可能額 − 支出 */
  carryOut: number;
}

export interface DailyBudgetStatus {
  key: DailyBudgetKey;
  month: MonthKey;
  today: ISODate;
  /** この月で日次予算を数え始めた日（記録を始めた月は記録開始日、それ以外は1日） */
  startDate: ISODate;
  /** 今日の基本予算 */
  base: number;
  /** 前日までの繰越額 */
  carryIn: number;
  /** 今日使える金額 */
  available: number;
  /** 今日使った金額 */
  todaySpent: number;
  /** 今日あと使える金額（＝翌日への繰越額。マイナスは今日の予算を超過） */
  todayRemaining: number;
  /** 明日の基本予算（今日が月末なら null：翌月はリセットされる） */
  tomorrowBase: number | null;
  /** 今月の予算（記録を始めた月は記録開始日からの分） */
  monthBudget: number;
  /** 今月使った金額 */
  monthSpent: number;
  /** 今月の残り予算 */
  monthRemaining: number;
  /** 今日を含む月末までの日数 */
  daysLeft: number;
  /** 数え始めた日から今日までの毎日の内訳 */
  days: DailyBudgetDay[];
}

function startDayOf(settings: DailySettings, month: MonthKey): number {
  const setup = settings.setupDate;
  if (!setup) return 1;
  const setupMonth = monthOf(setup);
  if (setupMonth === month) return dayOf(setup);
  // 記録開始より前の月は数えない
  return setupMonth > month ? daysInMonth(month) + 1 : 1;
}

export function dailyBudgetStatus(
  settings: DailySettings,
  txs: Transaction[],
  today: ISODate,
  key: DailyBudgetKey,
): DailyBudgetStatus {
  const cfg = dailyBudgetsOf(settings)[key];
  const month = monthOf(today);
  const dim = daysInMonth(month);
  const todayDay = dayOf(today);
  const startDay = startDayOf(settings, month);
  const offset = allottedThrough(cfg, month, startDay - 1);
  const allotted = (d: number) => (d < startDay ? 0 : allottedThrough(cfg, month, d) - offset);

  const spentByDay = new Array<number>(dim + 1).fill(0);
  let monthSpent = 0;
  for (const t of txs) {
    if (monthOf(t.date) !== month || !countsForDailyBudget(t, key, settings)) continue;
    const d = dayOf(t.date);
    if (d < startDay) continue;
    spentByDay[d] += t.amount;
    monthSpent += t.amount;
  }

  const days: DailyBudgetDay[] = [];
  let carry = 0;
  for (let d = startDay; d <= Math.min(todayDay, dim); d++) {
    const base = allotted(d) - allotted(d - 1);
    const available = carry + base;
    const spent = spentByDay[d];
    days.push({ date: dateInMonth(month, d), base, carryIn: carry, available, spent, carryOut: available - spent });
    carry = available - spent;
  }
  const t = days[days.length - 1];
  const monthBudget = allotted(dim);

  return {
    key,
    month,
    today,
    startDate: dateInMonth(month, Math.min(startDay, dim)),
    base: t?.base ?? 0,
    carryIn: t?.carryIn ?? 0,
    available: t?.available ?? 0,
    todaySpent: t?.spent ?? 0,
    todayRemaining: t?.carryOut ?? 0,
    tomorrowBase: todayDay < dim ? allotted(todayDay + 1) - allotted(todayDay) : null,
    monthBudget,
    monthSpent,
    monthRemaining: monthBudget - monthSpent,
    daysLeft: dim - todayDay + 1,
    days,
  };
}

export function dailyBudgetStatuses(
  settings: DailySettings,
  txs: Transaction[],
  today: ISODate,
): Record<DailyBudgetKey, DailyBudgetStatus> {
  return Object.fromEntries(DAILY_BUDGET_KEYS.map((k) => [k, dailyBudgetStatus(settings, txs, today, k)])) as Record<
    DailyBudgetKey,
    DailyBudgetStatus
  >;
}
