/**
 * ワーホリ資金シミュレーション。
 *
 * 1. 日本での期間（今日〜渡航日）: 毎月 (バイト収入 + 仕送り − 生活費 − 税金・社会保険料) を積み上げ、臨時出費を差し引く。
 * 2. 渡航時: 渡航費・ビザ申請費・海外保険費を差し引く。
 * 3. 海外での就労期間: 最初の「仕事が見つからない期間」は収入ゼロ。その後は 時給×週の勤務時間×52/12 を円換算し、税率を差し引く。
 * 4. 滞在の最後に世界旅行（費用を旅行月数で均等に配分）。
 * 5. 帰国時の残高と、帰国後の就活資金（初期値100万円）を比較する。
 */
import type { ISODate, MonthKey, ScenarioKey, ScenarioVars, SimulationParams } from "../types";
import { addMonths, firstDayOf, monthOf, monthRange, monthsBetween } from "./dates";

export const WEEKS_PER_MONTH = 52 / 12;

export type SimPhase = "japan" | "departure" | "jobless" | "work" | "travel";

export interface SimPoint {
  month: MonthKey;
  balance: number;
  phase: SimPhase;
}

export interface SimResult {
  scenario: ScenarioKey;
  timeline: SimPoint[];
  startBalance: number;
  jpMonths: number;
  jpMonthlyNet: number;
  /** 渡航直前（渡航費などを払う前） */
  atDeparture: number;
  departureCosts: number;
  /** 渡航費などを払った後 */
  afterDepartureCosts: number;
  workMonths: number;
  joblessMonths: number;
  travelMonths: number;
  /** 海外で働いている月の手取り収入（円） */
  abroadMonthlyIncome: number;
  abroadMonthlyLiving: number;
  /** 世界旅行に出る直前 */
  beforeTravel: number;
  atReturn: number;
  returnMonth: MonthKey;
  minBalance: number;
  minMonth: MonthKey;
  postReturnFund: number;
  /** 帰国時残高 − 就活資金（マイナスは不足） */
  surplus: number;
  ok: boolean;
  /** 就活資金を確保するのに必要な海外での週の勤務時間（不要なら0、算出不能なら null） */
  breakEvenWeeklyHours: number | null;
  /** 就活資金を確保したまま耐えられる「仕事が見つからない期間」の上限（か月） */
  maxJoblessMonths: number;
}

export interface SimContext {
  currentSavings: number;
  today: ISODate;
  departureDate: ISODate;
  postReturnFund: number;
}

export function runScenario(
  p: SimulationParams,
  key: ScenarioKey,
  ctx: SimContext,
): SimResult {
  const v: ScenarioVars = p.scenarios[key];
  const timeline: SimPoint[] = [];
  const startMonth = monthOf(ctx.today);
  const depMonth = monthOf(ctx.departureDate);

  // --- 日本での期間 ---
  const jpMonths = monthsBetween(ctx.today, ctx.departureDate);
  const jpMonthlyNet = v.jpWorkIncome + p.jpAllowance - p.jpLivingCost - p.monthlyTaxes;
  const start = ctx.currentSavings;
  timeline.push({ month: startMonth, balance: Math.round(start), phase: "japan" });
  if (depMonth > startMonth) {
    for (const m of monthRange(addMonths(startMonth, 1), depMonth)) {
      if (m === depMonth) break;
      const elapsed = monthsBetween(ctx.today, firstDayOf(m));
      const extraShare = jpMonths > 0 ? v.extraExpenses * (elapsed / jpMonths) : 0;
      timeline.push({
        month: m,
        balance: Math.round(start + jpMonthlyNet * elapsed - extraShare),
        phase: "japan",
      });
    }
  }
  const atDeparture = start + jpMonthlyNet * jpMonths - v.extraExpenses;
  const departureCosts = p.flightCost + p.visaCost + p.insuranceCost;
  const afterDepartureCosts = atDeparture - departureCosts;
  timeline.push({ month: depMonth, balance: Math.round(afterDepartureCosts), phase: "departure" });

  // --- 海外 ---
  const abroadMonths = Math.max(0, Math.round(p.abroadMonths));
  const travelMonths = Math.min(abroadMonths, Math.max(0, Math.round(p.travelMonths)));
  const workMonths = abroadMonths - travelMonths;
  const joblessMonths = Math.min(workMonths, Math.max(0, v.abroadJoblessMonths));
  const taxKeep = 1 - Math.min(100, Math.max(0, p.abroadTaxRate)) / 100;
  const incomePerHourJpy = v.abroadHourlyWage * p.fxRate * taxKeep * WEEKS_PER_MONTH;
  const abroadMonthlyIncome = Math.round(incomePerHourJpy * v.abroadWeeklyHours);
  const abroadMonthlyLiving = Math.round(v.abroadLivingCost * p.fxRate);
  const travelMonthlyCost = travelMonths > 0 ? p.worldTripCost / travelMonths : 0;

  let bal = afterDepartureCosts;
  let minBalance = Math.min(atDeparture, afterDepartureCosts);
  let minMonth = depMonth;
  let beforeTravel = bal;
  for (let i = 1; i <= abroadMonths; i++) {
    const m = addMonths(depMonth, i);
    let phase: SimPhase;
    // 月 i（1始まり）に部分的な無職期間（例: 1.5か月）も扱えるよう按分する
    const joblessPortion = Math.min(1, Math.max(0, joblessMonths - (i - 1)));
    if (i <= workMonths) {
      phase = joblessPortion >= 1 ? "jobless" : "work";
      const income = abroadMonthlyIncome * (1 - joblessPortion);
      bal += income + p.abroadAllowance - abroadMonthlyLiving - p.monthlyTaxes;
      if (i === workMonths) beforeTravel = bal;
    } else {
      phase = "travel";
      bal += p.abroadAllowance - travelMonthlyCost - p.monthlyTaxes;
    }
    if (bal < minBalance) {
      minBalance = bal;
      minMonth = m;
    }
    timeline.push({ month: m, balance: Math.round(bal), phase });
  }
  if (workMonths === 0) beforeTravel = afterDepartureCosts;
  const atReturn = bal;
  const surplus = atReturn - ctx.postReturnFund;

  // 損益分岐：就労できる月（無職期間を除く）で必要な週の勤務時間
  const paidMonths = workMonths - joblessMonths;
  let breakEvenWeeklyHours: number | null = null;
  if (incomePerHourJpy > 0 && paidMonths > 0) {
    const withoutWork = atReturn - abroadMonthlyIncome * paidMonths;
    const need = (ctx.postReturnFund - withoutWork) / (incomePerHourJpy * paidMonths);
    breakEvenWeeklyHours = Math.max(0, Math.round(need * 10) / 10);
  } else if (surplus >= 0) {
    breakEvenWeeklyHours = 0;
  }
  // 仕事なし期間の上限
  let maxJoblessMonths = joblessMonths;
  if (abroadMonthlyIncome > 0) {
    const extra = Math.floor(surplus / abroadMonthlyIncome);
    maxJoblessMonths = Math.max(0, Math.min(workMonths, joblessMonths + extra));
  } else {
    maxJoblessMonths = surplus >= 0 ? workMonths : 0;
  }

  return {
    scenario: key,
    timeline,
    startBalance: start,
    jpMonths,
    jpMonthlyNet,
    atDeparture: Math.round(atDeparture),
    departureCosts,
    afterDepartureCosts: Math.round(afterDepartureCosts),
    workMonths,
    joblessMonths,
    travelMonths,
    abroadMonthlyIncome,
    abroadMonthlyLiving,
    beforeTravel: Math.round(beforeTravel),
    atReturn: Math.round(atReturn),
    returnMonth: addMonths(depMonth, abroadMonths),
    minBalance: Math.round(minBalance),
    minMonth,
    postReturnFund: ctx.postReturnFund,
    surplus: Math.round(surplus),
    ok: surplus >= 0 && minBalance >= 0,
    breakEvenWeeklyHours,
    maxJoblessMonths,
  };
}

/**
 * シミュレーションの初期値。
 * 日本側の値は設定（仕送り・生活予算・貯金目標）から作り、海外側は「仮の値」。
 * 国・都市が決まったら画面から変更する前提。
 */
export function defaultSimulation(input: {
  monthlyAllowance: number;
  livingBudget: number;
  monthlyWorkTarget: number;
}): SimulationParams {
  const std = Math.round(input.monthlyWorkTarget);
  return {
    currentSavingsOverride: null,
    jpLivingCost: input.livingBudget,
    jpAllowance: input.monthlyAllowance,
    monthlyTaxes: 0,
    flightCost: 150000,
    visaCost: 70000,
    insuranceCost: 200000,
    worldTripCost: 800000,
    abroadMonths: 12,
    travelMonths: 2,
    currency: "AUD",
    fxRate: 100,
    abroadTaxRate: 15,
    abroadAllowance: 0,
    scenarios: {
      optimistic: {
        jpWorkIncome: Math.round(std * 1.15),
        abroadHourlyWage: 27,
        abroadWeeklyHours: 38,
        abroadJoblessMonths: 0,
        abroadLivingCost: 2000,
        extraExpenses: 50000,
      },
      standard: {
        jpWorkIncome: std,
        abroadHourlyWage: 25,
        abroadWeeklyHours: 30,
        abroadJoblessMonths: 1,
        abroadLivingCost: 2200,
        extraExpenses: 100000,
      },
      pessimistic: {
        jpWorkIncome: Math.round(std * 0.8),
        abroadHourlyWage: 24,
        abroadWeeklyHours: 18,
        abroadJoblessMonths: 3,
        abroadLivingCost: 2500,
        extraExpenses: 200000,
      },
    },
  };
}
