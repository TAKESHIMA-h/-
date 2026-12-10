/**
 * ダッシュボードなど複数の画面で使う計算結果をまとめて作る。
 * すべて登録データ（AppData）と「今日」から計算し、外部APIは使わない。
 */
import type { AppData, DailyBudgetKey, ISODate, Transaction } from "../types";
import { dailyBudgetStatuses, type DailyBudgetStatus } from "./daily-budget";
import { diffDays, firstDayOf, monthOf, yearOf } from "./dates";
import { assetSummary, type AssetSummary } from "./ledger";
import { budgetStatus, earningsNeeded, type BudgetStatus, type EarningsNeeded } from "./budget";
import { goalProgress, planAverage, type GoalProgress } from "./goals";
import {
  currentMonthExpected,
  projectAtDeparture,
  projectGoalEnd,
  savingsPace,
  type DepartureProjection,
  type Pace,
} from "./projection";
import { annualIncome, thresholdStatus, type AnnualIncome, type ThresholdStatus } from "./annual";
import { fundStatus, type FundStatus } from "./funds";
import { departureForecast, savingsForecast, type SavingsForecast } from "./forecast";

export interface Snapshot {
  today: ISODate;
  month: string;
  assets: AssetSummary;
  budget: BudgetStatus;
  /** 食費・交際費の日次予算（繰り越しあり） */
  daily: Record<DailyBudgetKey, DailyBudgetStatus>;
  goal: GoalProgress;
  earnings: EarningsNeeded;
  pace: Pace;
  /** 目標期間末の追加貯金見込み */
  goalEndProjection: number;
  departure: DepartureProjection;
  daysToDeparture: number;
  annual: AnnualIncome;
  thresholds: ThresholdStatus[];
  funds: FundStatus;
  /** 前の月以前で確定も取り消しもされていない予定支出（固定費）。古い順 */
  pastUnpaid: Transaction[];
  /** 予定日が来たのに確定していない予定（収入・支出。確認待ち）。古い順 */
  pending: Transaction[];
  /** 目標期間の月ごとの貯金見込み（収入目標・予定・実績から） */
  forecast: SavingsForecast;
  /** 予定と収入目標から見込んだ渡航時の総資産 */
  departureByForecast: number;
}

export function computeSnapshot(data: AppData, today: ISODate): Snapshot {
  const { settings, accounts, transactions: txs, funds } = data;
  const assets = assetSummary(accounts, txs, today);
  const budget = budgetStatus(settings, txs, today);
  const goal = goalProgress(settings, txs, today);
  const earnings = earningsNeeded(settings, budget, goal.currentTarget);
  const planMonthly = goal.status === "active" ? goal.avgRequiredInclCurrent : planAverage(settings);
  const pace = savingsPace(settings, txs, today, planMonthly);
  const expected = currentMonthExpected(settings, txs, today, pace.monthly);
  const goalEndProjection = projectGoalEnd(goal, pace, expected);
  const departure = projectAtDeparture(settings, accounts, txs, today, pace, goal);
  const annual = annualIncome(settings, txs, yearOf(today));
  const thresholds = settings.incomeThresholds.map((t) => thresholdStatus(settings, annual, t, today));
  return {
    today,
    month: monthOf(today),
    assets,
    budget,
    daily: dailyBudgetStatuses(settings, txs, today),
    goal,
    earnings,
    pace,
    goalEndProjection,
    departure,
    daysToDeparture: diffDays(today, settings.departureDate),
    annual,
    thresholds,
    funds: fundStatus(funds, assets.savings),
    pastUnpaid: pastUnpaidFixed(txs, today),
    pending: pendingPlanned(txs, today),
    forecast: savingsForecast(data, today),
    departureByForecast: departureForecast(data, today),
  };
}

/** 予定日が来たのに確定していない予定（確認待ち） */
export function pendingPlanned(txs: Transaction[], today: ISODate): Transaction[] {
  return txs
    .filter((t) => t.deletedAt === null && t.status === "planned" && t.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
}

/** 前の月以前の未確定の予定支出（月をまたいでも見失わないように） */
export function pastUnpaidFixed(txs: Transaction[], today: ISODate): Transaction[] {
  const start = firstDayOf(monthOf(today));
  return txs
    .filter((t) => t.deletedAt === null && t.status === "planned" && t.type === "expense" && t.date < start)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 目標期間の呼び方（例: 「2027年」/「2027年4月〜2028年3月」） */
export function goalPeriodLabel(settings: AppData["settings"]): string {
  const { startMonth, endMonth } = settings.goal;
  const sy = yearOf(startMonth);
  const ey = yearOf(endMonth);
  if (sy === ey && startMonth.endsWith("-01") && endMonth.endsWith("-12")) return `${sy}年`;
  const f = (m: string) => `${yearOf(m)}年${Number(m.slice(5))}月`;
  return `${f(startMonth)}〜${f(endMonth)}`;
}
