/**
 * 年間収入（1月〜12月）と、自分で設定した収入基準との比較。
 * 給与収入・業務委託（売上と必要経費）・仕送りを区別して集計する。
 * 扶養に入れる／外れるの判定はしない（基準額との比較のみ）。
 */
import type {
  AnnualIncomeAdjustment,
  IncomeThreshold,
  ISODate,
  MonthKey,
  Settings,
  ThresholdBasis,
  Transaction,
} from "../types";
import { makeMonth, monthNumber, monthOf, yearOf } from "./dates";
import { confirmedTx, grossAmount } from "./ledger";
import { firstFullMonth } from "./projection";

export interface AnnualMonthRow {
  month: MonthKey;
  /** 給与収入（額面） */
  salary: number;
  /** 業務委託の売上 */
  contractRevenue: number;
  /** 業務委託の必要経費 */
  contractExpenses: number;
  allowance: number;
  otherIncome: number;
}

export interface AnnualIncome {
  year: number;
  rows: AnnualMonthRow[];
  adjustment: AnnualIncomeAdjustment;
  salary: number;
  contractRevenue: number;
  contractExpenses: number;
  /** 業務委託の所得（売上 − 必要経費、0未満は0） */
  contractIncome: number;
  allowance: number;
  otherIncome: number;
}

const EMPTY_ADJ: AnnualIncomeAdjustment = { salary: 0, contractRevenue: 0, contractExpenses: 0 };

export function annualIncome(
  settings: Pick<Settings, "annualIncomeAdjustments">,
  txs: Transaction[],
  year: number,
): AnnualIncome {
  const rows: AnnualMonthRow[] = Array.from({ length: 12 }, (_, i) => ({
    month: makeMonth(year, i + 1),
    salary: 0,
    contractRevenue: 0,
    contractExpenses: 0,
    allowance: 0,
    otherIncome: 0,
  }));
  for (const t of confirmedTx(txs)) {
    if (yearOf(t.date) !== year) continue;
    const row = rows[monthNumber(monthOf(t.date)) - 1];
    if (t.type === "income") {
      switch (t.incomeKind) {
        case "salary":
          row.salary += grossAmount(t);
          break;
        case "contract":
          row.contractRevenue += grossAmount(t);
          break;
        case "allowance":
          row.allowance += t.amount;
          break;
        default:
          row.otherIncome += t.amount;
      }
    } else if (t.type === "expense" && t.businessSource) {
      row.contractExpenses += t.amount;
    }
  }
  const adjustment = settings.annualIncomeAdjustments[String(year)] ?? EMPTY_ADJ;
  const sum = (k: keyof AnnualMonthRow) =>
    rows.reduce((s, r) => s + (r[k] as number), 0);
  const salary = sum("salary") + adjustment.salary;
  const contractRevenue = sum("contractRevenue") + adjustment.contractRevenue;
  const contractExpenses = sum("contractExpenses") + adjustment.contractExpenses;
  return {
    year,
    rows,
    adjustment,
    salary,
    contractRevenue,
    contractExpenses,
    contractIncome: Math.max(0, contractRevenue - contractExpenses),
    allowance: sum("allowance"),
    otherIncome: sum("otherIncome"),
  };
}

export function basisOfRow(
  basis: ThresholdBasis,
  r: { salary: number; contractRevenue: number; contractExpenses: number },
): number {
  switch (basis) {
    case "salary":
      return r.salary;
    case "salary_plus_contract_income":
      return r.salary + Math.max(0, r.contractRevenue - r.contractExpenses);
    case "salary_plus_contract_revenue":
      return r.salary + r.contractRevenue;
  }
}

export interface ThresholdStatus {
  threshold: IncomeThreshold;
  /** 基準の計算方法での現在額 */
  current: number;
  /** 基準までの残り（マイナスは超過） */
  remaining: number;
  ratio: number;
  /** 今のペースでの年間見込み（データ不足なら null） */
  projected: number | null;
  /** 基準を超えそうな月（超えない・不明なら null） */
  crossingMonth: MonthKey | null;
  /** 残り月で基準内に収めるための月平均の上限（今月を含む） */
  monthlyRoom: number | null;
  /** 月ごとの累計（グラフ用） */
  cumulative: { month: MonthKey; value: number }[];
}

/**
 * 年間見込み = これまでの実績 + 平均月収 × 残り月。
 * 平均月収は、その年で丸1か月記録した完了月の平均。
 * 今月は「平均」と「今月の実績」の大きい方を見込む。
 */
export function thresholdStatus(
  settings: Pick<Settings, "setupDate">,
  annual: AnnualIncome,
  threshold: IncomeThreshold,
  today: ISODate,
): ThresholdStatus {
  const year = annual.year;
  const curYear = yearOf(today);
  const curMonthIdx = year === curYear ? monthNumber(monthOf(today)) - 1 : year < curYear ? 12 : -1;
  const adj = annual.adjustment;
  const adjValue = basisOfRow(threshold.basis, adj);
  // 経費は年間で差し引くため、月ごとの累計は「売上 − 経費」（0未満も許容）で積み上げる
  const monthlyRaw = annual.rows.map((r) =>
    threshold.basis === "salary"
      ? r.salary
      : threshold.basis === "salary_plus_contract_revenue"
        ? r.salary + r.contractRevenue
        : r.salary + r.contractRevenue - r.contractExpenses,
  );
  const current = basisOfRow(threshold.basis, {
    salary: annual.salary,
    contractRevenue: annual.contractRevenue,
    contractExpenses: annual.contractExpenses,
  });

  const cumulative: { month: MonthKey; value: number }[] = [];
  let acc = adjValue;
  for (let i = 0; i < 12; i++) {
    if (i > curMonthIdx) break;
    acc += monthlyRaw[i];
    cumulative.push({ month: annual.rows[i].month, value: Math.max(0, acc) });
  }

  let projected: number | null = null;
  let crossingMonth: MonthKey | null = null;
  let monthlyRoom: number | null = null;

  if (year < curYear) {
    projected = current;
  } else if (year === curYear) {
    const start = firstFullMonth(settings);
    const completed: number[] = [];
    for (let i = 0; i < curMonthIdx; i++) {
      if (start && annual.rows[i].month >= start) completed.push(monthlyRaw[i]);
    }
    const monthsLeftInclCurrent = 12 - curMonthIdx;
    monthlyRoom = Math.max(0, Math.floor((threshold.amount - (current - monthlyRaw[curMonthIdx])) / monthsLeftInclCurrent));
    if (completed.length) {
      const avg = completed.reduce((s, v) => s + v, 0) / completed.length;
      const curVal = monthlyRaw[curMonthIdx];
      const remainingFull = 11 - curMonthIdx;
      projected = Math.round(current + Math.max(0, avg - curVal) + avg * remainingFull);
      // 超える月を推定
      let run = current + Math.max(0, avg - curVal);
      if (current > threshold.amount) crossingMonth = annual.rows[curMonthIdx].month;
      else if (run > threshold.amount) crossingMonth = annual.rows[curMonthIdx].month;
      else {
        for (let i = curMonthIdx + 1; i < 12; i++) {
          run += avg;
          if (run > threshold.amount) {
            crossingMonth = annual.rows[i].month;
            break;
          }
        }
      }
    }
  }

  return {
    threshold,
    current,
    remaining: threshold.amount - current,
    ratio: threshold.amount > 0 ? current / threshold.amount : 0,
    projected,
    crossingMonth,
    monthlyRoom,
    cumulative,
  };
}
