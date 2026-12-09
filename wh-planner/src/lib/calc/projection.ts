/**
 * 将来予測：貯金ペース、期間末（2027年末）の追加貯金見込み、渡航時点の予想貯金額。
 *
 * ペースは「直近3か月（記録が丸1か月ある月のみ）の収入−支出の平均」。
 * まだ丸1か月の記録がない場合は、計画（月の貯金目標）をペースとして使い、その旨を表示する。
 */
import type { Account, ISODate, MonthKey, Settings, Transaction } from "../types";
import {
  addMonths,
  dayOf,
  firstDayOf,
  lastDayOf,
  monthOf,
  monthRange,
  monthsBetween,
} from "./dates";
import { assetSummary, netFlow, summarizeMonth } from "./ledger";
import { offPeriodTarget, type GoalProgress } from "./goals";

export interface Pace {
  monthly: number;
  basis: "actual" | "plan";
  monthsUsed: MonthKey[];
}

/** 丸1か月記録している最初の月 */
export function firstFullMonth(settings: Pick<Settings, "setupDate">): MonthKey | null {
  if (!settings.setupDate) return null;
  const m = monthOf(settings.setupDate);
  return dayOf(settings.setupDate) === 1 ? m : addMonths(m, 1);
}

export function savingsPace(
  settings: Pick<Settings, "setupDate" | "excludedFromLivingBudget">,
  txs: Transaction[],
  today: ISODate,
  planMonthly: number,
  maxMonths = 3,
): Pace {
  const start = firstFullMonth(settings);
  const current = monthOf(today);
  const months: MonthKey[] = [];
  if (start) {
    for (let i = 1; i <= maxMonths; i++) {
      const m = addMonths(current, -i);
      if (m < start) break;
      months.unshift(m);
    }
  }
  if (!months.length) return { monthly: planMonthly, basis: "plan", monthsUsed: [] };
  const total = months.reduce((s, m) => s + summarizeMonth(txs, m, settings).net, 0);
  return { monthly: Math.round(total / months.length), basis: "actual", monthsUsed: months };
}

/**
 * 今月の見込み貯金額。月の途中経過は仕送り・家賃のタイミングで上下するため、
 * 「ペース」と「途中経過 − 未払い固定費」の大きい方を使う。
 */
export function currentMonthExpected(
  settings: Pick<Settings, "excludedFromLivingBudget">,
  txs: Transaction[],
  today: ISODate,
  pace: number,
): number {
  const s = summarizeMonth(txs, monthOf(today), settings);
  return Math.max(pace, s.net - s.plannedUnpaid);
}

/** 期間末の追加貯金見込み */
export function projectGoalEnd(
  progress: GoalProgress,
  pace: Pace,
  currentExpected: number,
): number {
  if (progress.status === "ended") return progress.achievedToDate;
  if (progress.status === "before") return pace.monthly * progress.months.length;
  return (
    progress.achievedCompleted +
    currentExpected +
    pace.monthly * Math.max(0, progress.remainingMonthsInclCurrent - 1)
  );
}

export interface DepartureProjection {
  /** 今月初め（記録開始月は開始時点）の総資産 */
  baseAssets: number;
  /** 今月の見込み */
  currentExpected: number;
  /** 来月から渡航日までの月数（小数あり） */
  monthsAfterCurrent: number;
  /** ペースで貯めた場合の渡航時点の総資産 */
  byPace: number;
  /** 毎月の目標どおりに貯めた場合 */
  byPlan: number;
  pace: Pace;
}

export function projectAtDeparture(
  settings: Pick<
    Settings,
    "setupDate" | "departureDate" | "goal" | "monthlyTargetOverrides" | "excludedFromLivingBudget"
  >,
  accounts: Account[],
  txs: Transaction[],
  today: ISODate,
  pace: Pace,
  progress: GoalProgress,
): DepartureProjection {
  const assets = assetSummary(accounts, txs, today).total;
  const month = monthOf(today);
  const from =
    settings.setupDate && settings.setupDate > firstDayOf(month) ? settings.setupDate : firstDayOf(month);
  const currentNet = from <= today ? netFlow(txs, from, today) : 0;
  const baseAssets = assets - currentNet;

  if (today >= settings.departureDate) {
    return {
      baseAssets,
      currentExpected: currentNet,
      monthsAfterCurrent: 0,
      byPace: assets,
      byPlan: assets,
      pace,
    };
  }

  const currentExpected = currentMonthExpected(settings, txs, today, pace.monthly);
  const departureMonth = monthOf(settings.departureDate);
  const nextMonthStart = firstDayOf(addMonths(month, 1));
  const monthsAfterCurrent = departureMonth === month ? 0 : monthsBetween(nextMonthStart, settings.departureDate);

  // 計画どおり：今月以降、渡航日までの各月の目標（渡航月は日割り）
  let byPlan = baseAssets;
  const monthTarget = (m: MonthKey) =>
    progress.required[m] ?? progress.plan[m] ?? offPeriodTarget(settings, m);
  byPlan += Math.max(monthTarget(month), currentNet - summarizeMonth(txs, month, settings).plannedUnpaid);
  if (departureMonth > month) {
    for (const m of monthRange(addMonths(month, 1), departureMonth)) {
      const portion = m === departureMonth ? monthsBetween(firstDayOf(m), settings.departureDate) : 1;
      if (portion > 0) byPlan += monthTarget(m) * portion;
    }
  }

  return {
    baseAssets,
    currentExpected,
    monthsAfterCurrent,
    byPace: Math.round(baseAssets + currentExpected + pace.monthly * monthsAfterCurrent),
    byPlan: Math.round(byPlan),
    pace,
  };
}

/** 月末時点の総資産の推移（記録開始月〜今月） */
export function assetHistory(
  settings: Pick<Settings, "setupDate">,
  accounts: Account[],
  txs: Transaction[],
  today: ISODate,
): { month: MonthKey; total: number; savings: number }[] {
  if (!settings.setupDate) return [];
  return monthRange(monthOf(settings.setupDate), monthOf(today)).map((m) => {
    const asOf = m === monthOf(today) ? today : lastDayOf(m);
    const a = assetSummary(accounts, txs, asOf);
    return { month: m, total: a.total, savings: a.savings };
  });
}
