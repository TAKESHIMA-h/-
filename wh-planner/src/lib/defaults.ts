import type { Account, AccountKind, Fund, ISODate, Settings, Timestamp, Transaction } from "./types";
import { FUND_KEYS } from "./types";
import {
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_THRESHOLD_AMOUNT,
  FUND_LABELS,
} from "./constants";
import { defaultSimulation } from "./calc/simulation";

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function nowTs(): Timestamp {
  return new Date().toISOString();
}

export const DEFAULT_GOAL_AMOUNT = 1000000;
export const DEFAULT_DEPARTURE: ISODate = "2028-04-01";

export function createDefaultSettings(now: Timestamp = nowTs()): Settings {
  const monthlyAllowance = 86000;
  const livingBudget = 86000;
  return {
    id: "settings",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    setupCompleted: false,
    setupDate: null,
    departureDate: DEFAULT_DEPARTURE,
    goal: { amount: DEFAULT_GOAL_AMOUNT, startMonth: "2027-01", endMonth: "2027-12" },
    monthlyTargetOverrides: {},
    postReturnFund: 1000000,
    preDepartureTotalGoal: null,
    monthlyAllowance,
    livingBudget,
    categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS },
    excludedFromLivingBudget: ["wh_prep"],
    incomeThresholds: [
      {
        id: "threshold-default",
        name: "年間収入基準（参考）",
        amount: DEFAULT_THRESHOLD_AMOUNT,
        basis: "salary_plus_contract_income",
        note: "自分で意識している参考基準。条件に合わせて金額・計算方法を変更してください。",
      },
    ],
    annualIncomeAdjustments: {},
    simulation: defaultSimulation({
      monthlyAllowance,
      livingBudget,
      monthlyWorkTarget: Math.round(DEFAULT_GOAL_AMOUNT / 12),
    }),
    theme: "system",
    lastBackupAt: null,
    backupReminderDays: 14,
    defaultIncomeAccount: {},
    defaultExpenseAccountId: null,
  };
}

export function makeAccount(
  p: { name: string; kind: AccountKind; openingBalance: number; openingDate: ISODate; isSavings?: boolean; sortOrder: number },
  now: Timestamp = nowTs(),
): Account {
  return {
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    name: p.name,
    kind: p.kind,
    openingBalance: p.openingBalance,
    openingDate: p.openingDate,
    isSavings: p.isSavings ?? p.kind === "bank_savings",
    archived: false,
    sortOrder: p.sortOrder,
  };
}

export function makeDefaultFunds(postReturnFund: number, now: Timestamp = nowTs()): Fund[] {
  return FUND_KEYS.map((key, i) => ({
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    key,
    name: FUND_LABELS[key],
    target: key === "job_hunting" ? postReturnFund : 0,
    allocated: 0,
    sortOrder: i,
  }));
}

/** 取引の雛形（未指定の項目は null/空） */
export function makeTransaction(
  p: Partial<Transaction> & Pick<Transaction, "type" | "date" | "amount" | "accountId">,
  now: Timestamp = nowTs(),
): Transaction {
  return {
    id: p.id ?? newId(),
    createdAt: p.createdAt ?? now,
    updatedAt: now,
    deletedAt: null,
    status: p.status ?? "confirmed",
    toAccountId: null,
    incomeSource: null,
    incomeKind: null,
    hours: null,
    withheld: null,
    category: null,
    businessSource: null,
    fixedCostId: null,
    period: null,
    memo: "",
    ...p,
  };
}
