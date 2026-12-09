import type { Account, AccountKind, DailyBudgetConfig, DailyBudgetKey, Fund, ISODate, Settings, Timestamp, Transaction } from "./types";
import { DAILY_BUDGET_KEYS, FUND_KEYS } from "./types";
import {
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_DAILY_BUDGETS,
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
    dailyBudgets: cloneDailyBudgets(DEFAULT_DAILY_BUDGETS),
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

export function cloneDailyBudgets(src: Record<DailyBudgetKey, DailyBudgetConfig>): Record<DailyBudgetKey, DailyBudgetConfig> {
  return Object.fromEntries(DAILY_BUDGET_KEYS.map((k) => [k, { ...src[k], categories: [...src[k].categories] }])) as Record<
    DailyBudgetKey,
    DailyBudgetConfig
  >;
}

/**
 * 古い設定（日次予算の項目がない）を新しい形にする。記録や他の設定は変えない。
 * 食費・交際費などは日次予算で管理するようになるため、それらのカテゴリー予算は日次予算に置き換える。
 */
export function migrateSettings<T extends Partial<Settings>>(s: T): T {
  if (s.dailyBudgets) return s;
  const dailyBudgets = cloneDailyBudgets(DEFAULT_DAILY_BUDGETS);
  const managed = new Set(DAILY_BUDGET_KEYS.flatMap((k) => dailyBudgets[k].categories));
  const categoryBudgets = Object.fromEntries(
    Object.entries(s.categoryBudgets ?? {}).filter(([c]) => !managed.has(c as never)),
  ) as Settings["categoryBudgets"];
  return { ...s, dailyBudgets, categoryBudgets };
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
