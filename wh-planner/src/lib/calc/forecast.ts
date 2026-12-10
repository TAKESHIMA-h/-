/**
 * 貯金見込み：収入目標・予定（固定収支・サブスク・カレンダー）・実績から、月ごとの収入・支出・貯金を見込む。
 *
 * 収入（収入源ごと）
 * - 過ぎた月：実績だけ。
 * - 今月以降：実績 ＋ 予定。予定は実績と別のレコードなので二重に数えない（確定すると予定から実績に変わる）。
 *   今月の予定のうち、同じものらしい実績を別に入力済み（まだまとめていない）予定は数えない。
 *   「予定がない月は目標額で見込む」がオンの収入源は、予定＋実績が目標に届かない月を目標額で見込む。
 *   ただし固定収支（仕送りなど）で登録した収入源は、その金額を使う。カレンダー連携中の今月は予定＋実績だけを使う。
 * - Uber Eats など必要経費がある収入源は「売上 − 経費」（純利益）で数え、経費は支出に入れない。
 *
 * 支出
 * - 過ぎた月：実績（必要経費を除く）。
 * - 今月以降：食費・交際費などの日次予算は「予算」と「使った額＋予定」の大きいほう、
 *   予算を決めたカテゴリーも同じ、予算のないカテゴリーは「使った額＋予定」。生活費の合計が生活予算より少なければ生活予算。
 *   生活予算の対象外のカテゴリーは「使った額＋予定」。
 *
 * 税金・社会保険料・不定期の支出は、記録や予定として入れない限り含まれない。
 */
import type { AppData, DailyBudgetKey, ExpenseCategory, IncomeSource, ISODate, MonthKey, Settings } from "../types";
import { DAILY_BUDGET_KEYS, EXPENSE_CATEGORIES, INCOME_SOURCES } from "../types";
import { firstDayOf, monthOf, monthRange, monthsBetween } from "./dates";
import { assetSummary, isLivingExpense, netFlow, summarizeMonth } from "./ledger";
import { dailyBudgetsOf, monthlyAllotment, txDailyBudgetKey } from "./daily-budget";
import { plannedCoveredByActual } from "./match";

export type IncomeBasis = "actual" | "schedule" | "target" | "none";

export interface SourceForecast {
  /** 見込み（純額） */
  amount: number;
  /** 確定した実績（純額） */
  actual: number;
  /** 未確定の予定 */
  planned: number;
  target: number;
  basis: IncomeBasis;
}

export interface MonthForecast {
  month: MonthKey;
  kind: "past" | "current" | "future";
  income: number;
  bySource: Record<IncomeSource, SourceForecast>;
  expense: number;
  /** 支出の内訳 */
  living: number;
  dailyBudgets: Record<DailyBudgetKey, number>;
  outsideLiving: number;
  /** 見込みの貯金額（収入 − 支出） */
  net: number;
  /** 確定した実績だけの貯金額 */
  actualNet: number;
}

type ForecastData = Pick<AppData, "transactions" | "fixedCosts" | "calendarRules"> & {
  settings: Pick<
    Settings,
    | "setupDate"
    | "livingBudget"
    | "categoryBudgets"
    | "excludedFromLivingBudget"
    | "dailyBudgets"
    | "incomePlan"
    | "incomePlanFallback"
    | "google"
    | "goal"
  >;
};

const zero = <K extends string, V>(keys: readonly K[], v: () => V) => Object.fromEntries(keys.map((k) => [k, v()])) as Record<K, V>;

/** その月に、その収入源の固定収支（仕送りなど）が有効か */
function recurringCovers(data: ForecastData, source: IncomeSource, month: MonthKey): boolean {
  return data.fixedCosts.some(
    (f) =>
      f.deletedAt === null &&
      f.active &&
      f.type === "income" &&
      f.incomeSource === source &&
      (f.startDate ? monthOf(f.startDate) : f.startMonth) <= month &&
      (!f.endMonth || f.endMonth >= month) &&
      (!f.endDate || monthOf(f.endDate) >= month),
  );
}

/** カレンダー連携で、その収入源の予定を自動で作っているか */
function calendarCovers(data: ForecastData, source: IncomeSource): boolean {
  if (!data.settings.google?.connected || !data.settings.google.calendars.some((c) => c.selected)) return false;
  return data.calendarRules.some((r) => r.deletedAt === null && r.enabled && r.type === "income" && r.incomeSource === source);
}

export function forecastMonth(data: ForecastData, month: MonthKey, today: ISODate): MonthForecast {
  const { settings } = data;
  const current = monthOf(today);
  const kind: MonthForecast["kind"] = month < current ? "past" : month === current ? "current" : "future";
  const s = summarizeMonth(data.transactions, month, settings);
  const monthPlanned = data.transactions.filter((t) => t.deletedAt === null && t.status === "planned" && monthOf(t.date) === month);
  // 今月：実績を別に手入力した予定（まだまとめていないもの）は数えない
  const covered = kind === "current" ? plannedCoveredByActual(data.transactions, monthPlanned) : new Set<string>();
  const planned = covered.size ? monthPlanned.filter((t) => !covered.has(t.id)) : monthPlanned;

  // ---- 収入
  const plannedIncome = zero(INCOME_SOURCES, () => 0);
  for (const t of planned) if (t.type === "income") plannedIncome[t.incomeSource ?? "other"] += t.amount;
  const bySource = zero(INCOME_SOURCES, () => null as unknown as SourceForecast);
  let income = 0;
  for (const src of INCOME_SOURCES) {
    const actual = s.incomeBySource[src] - s.businessExpenseBySource[src];
    const target = settings.incomePlan?.[src] ?? 0;
    let amount = actual;
    let basis: IncomeBasis = actual !== 0 ? "actual" : "none";
    if (kind !== "past") {
      const scheduled = actual + plannedIncome[src];
      amount = scheduled;
      if (plannedIncome[src] > 0) basis = "schedule";
      const fixed = recurringCovers(data, src, month);
      const liveCalendar = kind === "current" && calendarCovers(data, src);
      if (!fixed && !liveCalendar && settings.incomePlanFallback?.[src] && target > scheduled) {
        amount = target;
        basis = "target";
      }
    }
    bySource[src] = { amount, actual, planned: kind === "past" ? 0 : plannedIncome[src], target, basis };
    income += amount;
  }

  // ---- 支出
  const cfg = dailyBudgetsOf(settings);
  const dailyBudgets = zero(DAILY_BUDGET_KEYS, () => 0);
  let living = 0;
  let outsideLiving = 0;
  if (kind === "past") {
    living = s.livingExpense;
    outsideLiving = s.excludedExpense;
    for (const t of data.transactions) {
      if (t.deletedAt !== null || t.status !== "confirmed" || t.type !== "expense" || monthOf(t.date) !== month) continue;
      if (!isLivingExpense(t, settings)) continue;
      const k = txDailyBudgetKey(t, settings);
      if (k) dailyBudgets[k] += t.amount;
    }
  } else {
    const envelopeUsed = zero(DAILY_BUDGET_KEYS, () => 0);
    const catUsed: Partial<Record<ExpenseCategory, number>> = {};
    for (const t of data.transactions) {
      if (t.deletedAt !== null || t.type !== "expense" || monthOf(t.date) !== month || t.businessSource || covered.has(t.id)) continue;
      if (!isLivingExpense(t, settings)) {
        outsideLiving += t.amount;
        continue;
      }
      const k = txDailyBudgetKey(t, settings);
      if (k) envelopeUsed[k] += t.amount;
      else catUsed[t.category ?? "other"] = (catUsed[t.category ?? "other"] ?? 0) + t.amount;
    }
    for (const k of DAILY_BUDGET_KEYS) {
      dailyBudgets[k] = Math.max(monthlyAllotment(cfg[k], month), envelopeUsed[k]);
      living += dailyBudgets[k];
    }
    for (const c of EXPENSE_CATEGORIES) {
      if (settings.excludedFromLivingBudget.includes(c)) continue;
      living += Math.max(settings.categoryBudgets[c] ?? 0, catUsed[c] ?? 0);
    }
    living = Math.max(settings.livingBudget, living);
  }
  const expense = living + outsideLiving;
  return {
    month,
    kind,
    income,
    bySource,
    expense,
    living,
    dailyBudgets,
    outsideLiving,
    net: income - expense,
    actualNet: s.net,
  };
}

export interface SavingsForecast {
  months: MonthForecast[];
  /** 期間の見込み合計 */
  total: number;
  /** 確定した実績の合計（今月の途中経過を含む） */
  actualToDate: number;
  minGoal: number;
  idealGoal: number;
  /** 最低目標・理想の目標との差（＋なら上回る見込み） */
  vsMin: number;
  vsIdeal: number;
  /** 見込みの月平均 */
  monthlyAverage: number;
}

/** 目標期間（または指定の期間）の月ごとの見込み */
export function savingsForecast(data: ForecastData, today: ISODate, range?: { from: MonthKey; to: MonthKey }): SavingsForecast {
  const from = range?.from ?? data.settings.goal.startMonth;
  const to = range?.to ?? data.settings.goal.endMonth;
  const months = from <= to ? monthRange(from, to).map((m) => forecastMonth(data, m, today)) : [];
  const total = months.reduce((s, m) => s + m.net, 0);
  const current = monthOf(today);
  const actualToDate = months.filter((m) => m.month <= current).reduce((s, m) => s + m.actualNet, 0);
  const minGoal = data.settings.goal.amount;
  const idealGoal = Math.max(minGoal, data.settings.goal.idealAmount ?? minGoal);
  return {
    months,
    total,
    actualToDate,
    minGoal,
    idealGoal,
    vsMin: total - minGoal,
    vsIdeal: total - idealGoal,
    monthlyAverage: months.length ? Math.round(total / months.length) : 0,
  };
}

export interface PlanSummary {
  income: number;
  incomeBySource: Record<IncomeSource, number>;
  /** 予算から計算した月の支出（食費・交際費は30日の月） */
  expense: number;
  expenseLines: { label: string; amount: number }[];
  savings: number;
  annual: number;
}

/** 設定した収入目標と予算から、計画上の月の収支（例: 186,000 − 99,500 = 86,500） */
export function planSummary(
  settings: Pick<Settings, "incomePlan" | "livingBudget" | "categoryBudgets" | "excludedFromLivingBudget" | "dailyBudgets">,
  labels: { category: Record<ExpenseCategory, string>; daily: Record<DailyBudgetKey, string> },
): PlanSummary {
  const incomeBySource = zero(INCOME_SOURCES, () => 0);
  for (const s of INCOME_SOURCES) incomeBySource[s] = settings.incomePlan?.[s] ?? 0;
  const income = INCOME_SOURCES.reduce((s, k) => s + incomeBySource[k], 0);
  const cfg = dailyBudgetsOf(settings);
  const managed = new Set(DAILY_BUDGET_KEYS.flatMap((k) => cfg[k].categories));
  const expenseLines: { label: string; amount: number }[] = [];
  for (const c of EXPENSE_CATEGORIES) {
    const b = settings.categoryBudgets[c] ?? 0;
    if (b > 0 && !managed.has(c) && !settings.excludedFromLivingBudget.includes(c)) expenseLines.push({ label: labels.category[c], amount: b });
  }
  // 30日の月で計算（食費1日1,000円・上限30,000円なら30,000円）
  for (const k of DAILY_BUDGET_KEYS) expenseLines.push({ label: labels.daily[k], amount: monthlyAllotment(cfg[k], "2027-04") });
  const sum = expenseLines.reduce((s, l) => s + l.amount, 0);
  const expense = Math.max(settings.livingBudget, sum);
  if (expense > sum) expenseLines.push({ label: "予算を決めていない分", amount: expense - sum });
  const savings = income - expense;
  return { income, incomeBySource, expense, expenseLines, savings, annual: savings * 12 };
}

/** 渡航日時点の総資産の見込み（今月初めの資産 ＋ 今月以降の毎月の見込み。渡航月は日割り） */
export function departureForecast(
  data: ForecastData & Pick<AppData, "accounts"> & { settings: Pick<Settings, "departureDate"> },
  today: ISODate,
): number {
  const assets = assetSummary(data.accounts, data.transactions, today).total;
  const month = monthOf(today);
  const from = data.settings.setupDate && data.settings.setupDate > firstDayOf(month) ? data.settings.setupDate : firstDayOf(month);
  const currentNet = from <= today ? netFlow(data.transactions, from, today) : 0;
  const base = assets - currentNet;
  const dep = data.settings.departureDate;
  if (today >= dep) return assets;
  const depMonth = monthOf(dep);
  // 今月中に渡航する場合は、今の資産をそのまま使う
  if (depMonth === month) return assets;
  let total = base;
  for (const m of monthRange(month, depMonth)) {
    const f = forecastMonth(data, m, today);
    total += m === depMonth ? f.net * monthsBetween(firstDayOf(m), dep) : f.net;
  }
  return Math.round(total);
}
