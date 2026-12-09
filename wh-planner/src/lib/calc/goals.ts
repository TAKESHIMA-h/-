/**
 * 貯金目標：月ごとの目標額と、未達・超過に応じた残り月の必要額の自動再計算。
 *
 * - 当初計画（plan）: 期間の目標額を、固定した月（overrides）以外で均等に割った額。
 * - 必要額（required）: 完了した月の実績を差し引いた残りを、今月以降の月で割り直した額。
 *   今月の必要額は「先月までの実績」だけから決まるので、月の途中で変動しない。
 */
import type { MonthKey, Settings, Transaction } from "../types";
import { diffMonths, monthOf, monthRange } from "./dates";
import { summarizeMonth } from "./ledger";

export function goalMonths(settings: Pick<Settings, "goal">): MonthKey[] {
  return monthRange(settings.goal.startMonth, settings.goal.endMonth);
}

/** 期間内の固定していない月の平均目標額 */
export function planAverage(settings: Pick<Settings, "goal" | "monthlyTargetOverrides">): number {
  const months = goalMonths(settings);
  if (!months.length) return 0;
  const fixed = months.filter((m) => settings.monthlyTargetOverrides[m] !== undefined);
  const fixedSum = fixed.reduce((s, m) => s + settings.monthlyTargetOverrides[m], 0);
  const free = months.length - fixed.length;
  return free > 0 ? Math.round((settings.goal.amount - fixedSum) / free) : 0;
}

/** 当初計画の月別目標 */
export function planTargets(
  settings: Pick<Settings, "goal" | "monthlyTargetOverrides">,
): Record<MonthKey, number> {
  const avg = planAverage(settings);
  const out: Record<MonthKey, number> = {};
  for (const m of goalMonths(settings)) {
    out[m] = settings.monthlyTargetOverrides[m] ?? avg;
  }
  return out;
}

export type GoalStatus = "before" | "active" | "ended";

export interface GoalProgress {
  months: MonthKey[];
  status: GoalStatus;
  currentMonth: MonthKey;
  /** 期間内で今月までの各月の実績（収入 − 支出） */
  actualByMonth: Record<MonthKey, number>;
  /** 完了した月（今月より前）の実績合計 */
  achievedCompleted: number;
  /** 今月の途中経過を含む実績合計 */
  achievedToDate: number;
  /** 達成率（0〜） */
  rate: number;
  plan: Record<MonthKey, number>;
  /** 今月以降の必要額（再計算後） */
  required: Record<MonthKey, number>;
  /** 今月の貯金目標 */
  currentTarget: number;
  /** 今月を含む残り月数（期間内） */
  remainingMonthsInclCurrent: number;
  /** 今月を含め、残り期間で必要な月平均 */
  avgRequiredInclCurrent: number;
  /** 今月の途中実績を差し引き、来月以降で必要な月平均（来月以降がなければ null） */
  avgRequiredAfterCurrent: number | null;
  /** 先月までの計画累計に対する実績の差（＋なら上回り） */
  diffVsPlanCompleted: number;
}

/** 期間外の月（例: 期間前の月や渡航直前の月）の目標 */
export function offPeriodTarget(
  settings: Pick<Settings, "goal" | "monthlyTargetOverrides">,
  month: MonthKey,
): number {
  return settings.monthlyTargetOverrides[month] ?? planAverage(settings);
}

export function goalProgress(
  settings: Pick<Settings, "goal" | "monthlyTargetOverrides" | "excludedFromLivingBudget">,
  txs: Transaction[],
  today: string,
): GoalProgress {
  const months = goalMonths(settings);
  const currentMonth = monthOf(today);
  const plan = planTargets(settings);
  const first = months[0];
  const last = months[months.length - 1];
  const status: GoalStatus = !months.length
    ? "ended"
    : currentMonth < first
      ? "before"
      : currentMonth > last
        ? "ended"
        : "active";

  const actualByMonth: Record<MonthKey, number> = {};
  let achievedCompleted = 0;
  let achievedToDate = 0;
  let planCompleted = 0;
  for (const m of months) {
    if (m > currentMonth) break;
    const net = summarizeMonth(txs, m, settings).net;
    actualByMonth[m] = net;
    achievedToDate += net;
    if (m < currentMonth) {
      achievedCompleted += net;
      planCompleted += plan[m];
    }
  }

  const remaining = months.filter((m) => m >= currentMonth);
  const required: Record<MonthKey, number> = {};
  const remainingGoal = settings.goal.amount - achievedCompleted;
  if (remaining.length) {
    const fixed = remaining.filter((m) => settings.monthlyTargetOverrides[m] !== undefined);
    const fixedSum = fixed.reduce((s, m) => s + settings.monthlyTargetOverrides[m], 0);
    const freeCount = remaining.length - fixed.length;
    const each = freeCount > 0 ? Math.max(0, Math.round((remainingGoal - fixedSum) / freeCount)) : 0;
    for (const m of remaining) required[m] = settings.monthlyTargetOverrides[m] ?? each;
  }

  const currentTarget =
    status === "active" ? required[currentMonth] : offPeriodTarget(settings, currentMonth);

  const remainingMonthsInclCurrent = remaining.length;
  const avgRequiredInclCurrent =
    remainingMonthsInclCurrent > 0 ? Math.max(0, Math.round(remainingGoal / remainingMonthsInclCurrent)) : 0;
  const afterCount = status === "active" ? remaining.length - 1 : remaining.length;
  const afterGoal = settings.goal.amount - (status === "active" ? achievedToDate : achievedCompleted);
  const avgRequiredAfterCurrent = afterCount > 0 ? Math.max(0, Math.round(afterGoal / afterCount)) : null;

  return {
    months,
    status,
    currentMonth,
    actualByMonth,
    achievedCompleted,
    achievedToDate,
    rate: settings.goal.amount > 0 ? achievedToDate / settings.goal.amount : 0,
    plan,
    required,
    currentTarget,
    remainingMonthsInclCurrent,
    avgRequiredInclCurrent,
    avgRequiredAfterCurrent,
    diffVsPlanCompleted: achievedCompleted - planCompleted,
  };
}

/** 期間の月数 */
export function goalLength(settings: Pick<Settings, "goal">): number {
  return Math.max(0, diffMonths(settings.goal.startMonth, settings.goal.endMonth) + 1);
}
