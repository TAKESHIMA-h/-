/**
 * 月間予算：残り生活予算、未払い固定費、1日あたりの使用可能額、カテゴリー別の残り、
 * 今月あといくら稼げばよいか。
 *
 * 考え方
 * - 生活予算（初期値は仕送りと同じ 86,000 円）から、確定した生活費を引いたものが「残り生活予算」。
 * - そこから未払いの固定費を先に確保した残りが「自由に使える額」。
 * - 自由に使える額を、今日を含む残り日数で割ったものが「1日あたりの使用可能額」。
 *   今日使った分（固定費の支払いを除く）を足し戻してから割るので、1日の中で目安額が変わらない。
 * - 貯金は「仕送りで生活費、アルバイト収入を貯金へ」という方針で、収入目標側で確保する。
 * - 食費・交際費などのカテゴリーは日次予算（daily-budget.ts）で管理するので、カテゴリー別の予算行には含めない。
 */
import type { ExpenseCategory, ISODate, Settings, Transaction } from "../types";
import { EXPENSE_CATEGORIES } from "../types";
import { daysInMonth, daysLeftInMonth, dayOf, monthOf } from "./dates";
import { isLivingExpense, summarizeMonth, type MonthSummary } from "./ledger";
import { dailyBudgetKeyOf, dailyBudgetsOf, monthlyAllotment, txDailyBudgetKey } from "./daily-budget";
import { DAILY_BUDGET_KEYS } from "../types";

export interface CategoryBudgetLine {
  category: ExpenseCategory;
  budget: number;
  /** 確定済みの支出 */
  spent: number;
  /** 未払いの予定支出（固定費） */
  planned: number;
  /** budget − spent − planned（マイナスは超過） */
  remaining: number;
  /** 確定済み支出の予算に対する割合 */
  ratio: number;
}

export interface BudgetStatus {
  month: string;
  today: ISODate;
  daysInMonth: number;
  /** 今日を含む月末までの日数 */
  daysLeft: number;
  livingBudget: number;
  /** 確定済みの生活費 */
  livingSpent: number;
  /** 固定費として確定済みの生活費 */
  fixedPaid: number;
  /** 固定費以外の生活費（変動費） */
  variableSpent: number;
  /** 未払いの固定費（生活予算の対象分） */
  unpaidFixed: number;
  unpaidFixedItems: Transaction[];
  /** 生活予算 − 確定済み生活費 */
  remainingLiving: number;
  /** 残り生活予算 − 未払い固定費（マイナスは超過） */
  freeToSpend: number;
  /** 今日使った変動費 */
  todayVariableSpent: number;
  /** 今日の目安額（1日あたりの使用可能額） */
  dailyAllowance: number;
  /** 今日あと使える額（マイナスは今日の目安を超過） */
  todayRemaining: number;
  categories: CategoryBudgetLine[];
  /** 予算を設定していないカテゴリー向けの自由枠（日次予算のカテゴリーを除く） */
  unbudgeted: { allocated: number; spent: number; remaining: number };
  /** カテゴリー予算と日次予算（この月の分）の合計。生活予算を超えていれば見直しが必要 */
  plannedTotal: number;
  /** 確定済み＋未払い固定費が予算を超えた額 */
  overBudget: number;
  /** 今のペースが続いた場合の月末の生活費（月の初めは null） */
  projectedLivingSpend: number | null;
  /** 生活予算の対象外の支出（必要経費・対象外カテゴリー） */
  outsideBudgetSpent: number;
  summary: MonthSummary;
}

/** ペース予測を出し始める日（それより前は支出の偏りが大きいため） */
export const PACE_MIN_DAY = 7;

export function budgetStatus(
  settings: Pick<Settings, "livingBudget" | "categoryBudgets" | "excludedFromLivingBudget"> & Partial<Pick<Settings, "dailyBudgets">>,
  txs: Transaction[],
  today: ISODate,
): BudgetStatus {
  const month = monthOf(today);
  const summary = summarizeMonth(txs, month, settings);
  const dim = daysInMonth(month);
  const daysLeft = daysLeftInMonth(today);

  let fixedPaid = 0;
  let todayVariableSpent = 0;
  const spentByCat: Record<string, number> = {};
  const plannedByCat: Record<string, number> = {};
  const unpaidFixedItems: Transaction[] = [];
  let unpaidFixed = 0;

  for (const t of txs) {
    if (t.deletedAt !== null || t.type !== "expense" || monthOf(t.date) !== month) continue;
    if (!isLivingExpense(t, settings)) continue;
    // 日次予算に入る支出（カテゴリーで決まるもの・サブスクを交際費に含めたもの）はカテゴリー別の集計に入れない
    const cat = txDailyBudgetKey(t, settings) ? "__daily" : (t.category ?? "other");
    if (t.status === "planned") {
      unpaidFixed += t.amount;
      unpaidFixedItems.push(t);
      plannedByCat[cat] = (plannedByCat[cat] ?? 0) + t.amount;
      continue;
    }
    spentByCat[cat] = (spentByCat[cat] ?? 0) + t.amount;
    if (t.fixedCostId) fixedPaid += t.amount;
    else if (t.date === today) todayVariableSpent += t.amount;
  }
  unpaidFixedItems.sort((a, b) => a.date.localeCompare(b.date));

  const livingSpent = summary.livingExpense;
  const variableSpent = livingSpent - fixedPaid;
  const remainingLiving = settings.livingBudget - livingSpent;
  const freeToSpend = remainingLiving - unpaidFixed;
  const dailyAllowance = Math.max(0, Math.floor((freeToSpend + todayVariableSpent) / daysLeft));
  const todayRemaining = dailyAllowance - todayVariableSpent;

  const categories: CategoryBudgetLine[] = [];
  let budgetedTotal = 0;
  let unbudgetedSpent = 0;
  for (const c of EXPENSE_CATEGORIES) {
    if (settings.excludedFromLivingBudget.includes(c)) continue;
    // 日次予算で管理するカテゴリーは別に集計する
    if (dailyBudgetKeyOf(settings, c)) continue;
    const budget = settings.categoryBudgets[c] ?? 0;
    const spent = spentByCat[c] ?? 0;
    const planned = plannedByCat[c] ?? 0;
    if (budget > 0) {
      budgetedTotal += budget;
      categories.push({
        category: c,
        budget,
        spent,
        planned,
        remaining: budget - spent - planned,
        ratio: spent / budget,
      });
    } else {
      unbudgetedSpent += spent + planned;
    }
  }
  const dailyCfg = dailyBudgetsOf(settings);
  const dailyTotal = DAILY_BUDGET_KEYS.reduce((s, k) => s + monthlyAllotment(dailyCfg[k], month), 0);
  const plannedTotal = budgetedTotal + dailyTotal;
  const unbudgetedAllocated = Math.max(0, settings.livingBudget - plannedTotal);

  const day = dayOf(today);
  const projectedLivingSpend =
    day >= PACE_MIN_DAY ? Math.round(fixedPaid + unpaidFixed + (variableSpent / day) * dim) : null;

  return {
    month,
    today,
    daysInMonth: dim,
    daysLeft,
    livingBudget: settings.livingBudget,
    livingSpent,
    fixedPaid,
    variableSpent,
    unpaidFixed,
    unpaidFixedItems,
    remainingLiving,
    freeToSpend,
    todayVariableSpent,
    dailyAllowance,
    todayRemaining,
    categories,
    unbudgeted: {
      allocated: unbudgetedAllocated,
      spent: unbudgetedSpent,
      remaining: unbudgetedAllocated - unbudgetedSpent,
    },
    plannedTotal,
    overBudget: Math.max(0, livingSpent + unpaidFixed - settings.livingBudget),
    projectedLivingSpend,
    outsideBudgetSpent: summary.businessExpense + summary.excludedExpense,
    summary,
  };
}

export interface EarningsNeeded {
  /** 今月の貯金目標 */
  target: number;
  /** 今月の支出見込み（予算内に収まる前提、超過分は反映） */
  spendingForecast: number;
  /** まだ受け取っていない仕送りの見込み */
  allowancePending: number;
  /** 今月あと稼ぐ必要がある額（0 なら達成見込み） */
  remaining: number;
  /** 目標達成に必要な今月の総収入 */
  incomeNeeded: number;
}

/**
 * 今月の残り収入目標。
 * 必要な収入 = 貯金目標 + 支出見込み。そこから受取済みの収入と、未受取の仕送り見込みを引いた残り。
 */
export function earningsNeeded(
  settings: Pick<Settings, "monthlyAllowance" | "livingBudget">,
  status: BudgetStatus,
  target: number,
): EarningsNeeded {
  const s = status.summary;
  const plannedOutsideBudget = s.plannedUnpaid - s.plannedUnpaidLiving;
  const spendingForecast =
    status.outsideBudgetSpent +
    plannedOutsideBudget +
    Math.max(settings.livingBudget, status.livingSpent + status.unpaidFixed);
  const allowancePending = Math.max(0, settings.monthlyAllowance - s.incomeBySource.allowance);
  const incomeNeeded = target + spendingForecast;
  const remaining = Math.max(0, incomeNeeded - s.income - allowancePending);
  return { target, spendingForecast, allowancePending, remaining, incomeNeeded };
}
