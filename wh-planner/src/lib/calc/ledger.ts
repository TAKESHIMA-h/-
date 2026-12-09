/**
 * 台帳の基本計算：有効な取引の抽出、口座残高、月次の収支集計。
 */
import type {
  Account,
  ExpenseCategory,
  IncomeKind,
  IncomeSource,
  ISODate,
  MonthKey,
  Settings,
  Transaction,
} from "../types";
import { EXPENSE_CATEGORIES, INCOME_KINDS, INCOME_SOURCES } from "../types";
import { WORK_SOURCES } from "../constants";
import { monthOf } from "./dates";

export const isAlive = <T extends { deletedAt: string | null }>(r: T) => r.deletedAt === null;

/** 削除されていない確定済み取引 */
export function confirmedTx(txs: Transaction[]): Transaction[] {
  return txs.filter((t) => t.deletedAt === null && t.status === "confirmed");
}

/** 削除されていない予定支出 */
export function plannedTx(txs: Transaction[]): Transaction[] {
  return txs.filter((t) => t.deletedAt === null && t.status === "planned");
}

/** 収入の額面（源泉徴収などの差引前） */
export function grossAmount(t: Transaction): number {
  return t.amount + (t.withheld ?? 0);
}

/**
 * 口座ごとの残高（asOf 日の終わり時点）。
 * 口座の openingDate より前の取引は開始残高に含まれているものとして反映しない。
 */
export function accountBalances(
  accounts: Account[],
  txs: Transaction[],
  asOf: ISODate,
): Record<string, number> {
  const bal: Record<string, number> = {};
  const opening: Record<string, ISODate> = {};
  for (const a of accounts) {
    if (a.deletedAt !== null) continue;
    if (a.openingDate > asOf) continue;
    bal[a.id] = a.openingBalance;
    opening[a.id] = a.openingDate;
  }
  const apply = (accountId: string | null, date: ISODate, delta: number) => {
    if (!accountId || !(accountId in bal)) return;
    if (date < opening[accountId]) return;
    bal[accountId] += delta;
  };
  for (const t of confirmedTx(txs)) {
    if (t.date > asOf) continue;
    switch (t.type) {
      case "income":
        apply(t.accountId, t.date, t.amount);
        break;
      case "expense":
        apply(t.accountId, t.date, -t.amount);
        break;
      case "transfer":
        apply(t.accountId, t.date, -t.amount);
        apply(t.toAccountId, t.date, t.amount);
        break;
      case "adjustment":
        apply(t.accountId, t.date, t.amount);
        break;
    }
  }
  return bal;
}

export interface AssetSummary {
  total: number;
  /** 貯金として数える口座の合計（該当口座がなければ総資産） */
  savings: number;
  savingsAccountsDefined: boolean;
  byAccount: Record<string, number>;
}

export function assetSummary(accounts: Account[], txs: Transaction[], asOf: ISODate): AssetSummary {
  const byAccount = accountBalances(accounts, txs, asOf);
  const alive = accounts.filter((a) => a.deletedAt === null);
  const total = Object.values(byAccount).reduce((s, v) => s + v, 0);
  const savingsAccounts = alive.filter((a) => a.isSavings);
  const savings = savingsAccounts.length
    ? savingsAccounts.reduce((s, a) => s + (byAccount[a.id] ?? 0), 0)
    : total;
  return { total, savings, savingsAccountsDefined: savingsAccounts.length > 0, byAccount };
}

/** 生活予算の対象になる支出か（必要経費・対象外カテゴリーを除く） */
export function isLivingExpense(t: Transaction, settings: Pick<Settings, "excludedFromLivingBudget">): boolean {
  if (t.type !== "expense") return false;
  if (t.businessSource) return false;
  if (t.category && settings.excludedFromLivingBudget.includes(t.category)) return false;
  return true;
}

const zeroRecord = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

export interface MonthSummary {
  month: MonthKey;
  income: number;
  /** 仕送り・その他収入を除く労働収入 */
  workIncome: number;
  incomeBySource: Record<IncomeSource, number>;
  incomeByKind: Record<IncomeKind, number>;
  hoursBySource: Record<IncomeSource, number>;
  /** 勤務時間が入力された収入の合計（実質時給の計算用） */
  incomeWithHoursBySource: Record<IncomeSource, number>;
  expense: number;
  expenseByCategory: Record<ExpenseCategory, number>;
  /** 生活予算の対象となる支出 */
  livingExpense: number;
  /** 必要経費（収入源ごと） */
  businessExpenseBySource: Record<IncomeSource, number>;
  businessExpense: number;
  /** 生活予算の対象外カテゴリーの支出（必要経費を除く） */
  excludedExpense: number;
  /** 収入 − 支出（＝この月の貯金額） */
  net: number;
  /** 未確定の予定支出（固定費） */
  plannedUnpaid: number;
  plannedUnpaidLiving: number;
  txCount: number;
}

/** 指定月の収支集計（確定済み取引のみ）。from/to で日付範囲を絞り込める */
export function summarizeMonth(
  txs: Transaction[],
  month: MonthKey,
  settings: Pick<Settings, "excludedFromLivingBudget">,
  range?: { from?: ISODate; to?: ISODate },
): MonthSummary {
  const s: MonthSummary = {
    month,
    income: 0,
    workIncome: 0,
    incomeBySource: zeroRecord(INCOME_SOURCES),
    incomeByKind: zeroRecord(INCOME_KINDS),
    hoursBySource: zeroRecord(INCOME_SOURCES),
    incomeWithHoursBySource: zeroRecord(INCOME_SOURCES),
    expense: 0,
    expenseByCategory: zeroRecord(EXPENSE_CATEGORIES),
    livingExpense: 0,
    businessExpenseBySource: zeroRecord(INCOME_SOURCES),
    businessExpense: 0,
    excludedExpense: 0,
    net: 0,
    plannedUnpaid: 0,
    plannedUnpaidLiving: 0,
    txCount: 0,
  };
  for (const t of txs) {
    if (t.deletedAt !== null) continue;
    if (monthOf(t.date) !== month) continue;
    if (range?.from && t.date < range.from) continue;
    if (range?.to && t.date > range.to) continue;
    if (t.status === "planned") {
      if (t.type === "expense") {
        s.plannedUnpaid += t.amount;
        if (isLivingExpense(t, settings)) s.plannedUnpaidLiving += t.amount;
      }
      continue;
    }
    if (t.type === "income") {
      s.txCount++;
      const src = t.incomeSource ?? "other";
      const kind = t.incomeKind ?? "other";
      s.income += t.amount;
      s.incomeBySource[src] += t.amount;
      s.incomeByKind[kind] += t.amount;
      if (WORK_SOURCES.includes(src)) s.workIncome += t.amount;
      if (t.hours && t.hours > 0) {
        s.hoursBySource[src] += t.hours;
        s.incomeWithHoursBySource[src] += t.amount;
      }
    } else if (t.type === "expense") {
      s.txCount++;
      s.expense += t.amount;
      s.expenseByCategory[t.category ?? "other"] += t.amount;
      if (t.businessSource) {
        s.businessExpense += t.amount;
        s.businessExpenseBySource[t.businessSource] += t.amount;
      } else if (isLivingExpense(t, settings)) {
        s.livingExpense += t.amount;
      } else {
        s.excludedExpense += t.amount;
      }
    }
  }
  s.net = s.income - s.expense;
  return s;
}

/** 期間内の各月の集計 */
export function summarizeMonths(
  txs: Transaction[],
  months: MonthKey[],
  settings: Pick<Settings, "excludedFromLivingBudget">,
): MonthSummary[] {
  return months.map((m) => summarizeMonth(txs, m, settings));
}

/** 収入 − 支出（確定済み、from〜to 両端含む） */
export function netFlow(txs: Transaction[], from: ISODate, to: ISODate): number {
  let net = 0;
  for (const t of confirmedTx(txs)) {
    if (t.date < from || t.date > to) continue;
    if (t.type === "income") net += t.amount;
    else if (t.type === "expense") net -= t.amount;
  }
  return net;
}

/**
 * 実質時給。Uber Eats など必要経費がある収入源は経費を差し引いて計算する。
 * 勤務時間が入力された記録のみを対象にする。
 */
export function effectiveHourly(
  incomeWithHours: number,
  hours: number,
  businessExpense: number,
  totalIncome: number,
): number | null {
  if (hours <= 0) return null;
  // 経費は勤務時間ありの収入の割合に応じて按分する
  const share = totalIncome > 0 ? incomeWithHours / totalIncome : 1;
  return Math.round((incomeWithHours - businessExpense * share) / hours);
}
