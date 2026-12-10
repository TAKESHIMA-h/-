import type {
  Account,
  AccountKind,
  CalendarRule,
  DailyBudgetConfig,
  DailyBudgetKey,
  FixedCost,
  Fund,
  GoogleCalendarSettings,
  ISODate,
  Settings,
  Timestamp,
  Transaction,
} from "./types";
import { DAILY_BUDGET_KEYS, FUND_KEYS } from "./types";
import {
  DEFAULT_CALENDAR_RULES,
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_DAILY_BUDGETS,
  DEFAULT_IDEAL_GOAL,
  DEFAULT_INCOME_PLAN,
  DEFAULT_INCOME_PLAN_FALLBACK,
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
    goal: { amount: DEFAULT_GOAL_AMOUNT, idealAmount: DEFAULT_IDEAL_GOAL, startMonth: "2027-01", endMonth: "2027-12" },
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
    incomePlan: { ...DEFAULT_INCOME_PLAN, allowance: monthlyAllowance },
    incomePlanFallback: { ...DEFAULT_INCOME_PLAN_FALLBACK },
    google: defaultGoogleSettings(),
    importMemory: {},
  };
}

export function defaultGoogleSettings(): GoogleCalendarSettings {
  return { clientId: "", connected: false, calendars: [], lastSyncAt: null, lastError: null, syncIntervalMinutes: 15 };
}

export function cloneDailyBudgets(src: Record<DailyBudgetKey, DailyBudgetConfig>): Record<DailyBudgetKey, DailyBudgetConfig> {
  return Object.fromEntries(DAILY_BUDGET_KEYS.map((k) => [k, { ...src[k], categories: [...src[k].categories] }])) as Record<
    DailyBudgetKey,
    DailyBudgetConfig
  >;
}

/**
 * 古い設定を新しい形にする。記録や他の設定は変えない。足りない項目だけ初期値で補う。
 * - v2: 食費・交際費などは日次予算で管理するようになるため、それらのカテゴリー予算は日次予算に置き換える。
 * - v3: 収入目標・理想の貯金目標・カレンダー連携・CSV 取り込みの設定を追加。
 */
export function migrateSettings<T extends Partial<Settings>>(s: T): T {
  let out = s;
  if (!out.dailyBudgets) {
    const dailyBudgets = cloneDailyBudgets(DEFAULT_DAILY_BUDGETS);
    const managed = new Set(DAILY_BUDGET_KEYS.flatMap((k) => dailyBudgets[k].categories));
    const categoryBudgets = Object.fromEntries(
      Object.entries(out.categoryBudgets ?? {}).filter(([c]) => !managed.has(c as never)),
    ) as Settings["categoryBudgets"];
    out = { ...out, dailyBudgets, categoryBudgets };
  }
  if (!out.incomePlan || !out.incomePlanFallback || !out.google || !out.importMemory) {
    out = {
      ...out,
      incomePlan: { ...DEFAULT_INCOME_PLAN, ...(out.incomePlan ?? {}), allowance: out.incomePlan?.allowance ?? out.monthlyAllowance ?? DEFAULT_INCOME_PLAN.allowance },
      incomePlanFallback: { ...DEFAULT_INCOME_PLAN_FALLBACK, ...(out.incomePlanFallback ?? {}) },
      google: { ...defaultGoogleSettings(), ...(out.google ?? {}) },
      importMemory: out.importMemory ?? {},
    };
  }
  if (out.goal && out.goal.idealAmount === undefined) {
    out = { ...out, goal: { ...out.goal, idealAmount: Math.max(DEFAULT_IDEAL_GOAL, out.goal.amount) } };
  }
  return out;
}

/** 古い固定費（v2 までは毎月の固定支出だけ）を固定収支の形にする */
export function normalizeRecurring(fc: FixedCost): Required<Pick<FixedCost, "type" | "frequency" | "interval" | "intervalUnit" | "variable" | "autoConfirm">> &
  FixedCost {
  return {
    ...fc,
    type: fc.type ?? "expense",
    incomeSource: fc.incomeSource ?? null,
    incomeKind: fc.incomeKind ?? null,
    frequency: fc.frequency ?? "monthly",
    interval: fc.interval && fc.interval > 0 ? fc.interval : 1,
    intervalUnit: fc.intervalUnit ?? "month",
    startDate: fc.startDate ?? null,
    endDate: fc.endDate ?? null,
    variable: fc.variable ?? ["electricity", "water", "gas"].includes(fc.category),
    autoConfirm: fc.autoConfirm ?? false,
    memo: fc.memo ?? "",
  };
}

/** カレンダー連携の初期ルール */
export function makeDefaultCalendarRules(accounts: { cash: string | null; main: string | null }, now: Timestamp = nowTs()): CalendarRule[] {
  return DEFAULT_CALENDAR_RULES.map((r) => ({
    ...r,
    calendarIds: [...r.calendarIds],
    payday: { ...r.payday },
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    accountId: r.type === "income" && r.incomeSource === "fishing_port" ? accounts.cash : accounts.main,
  }));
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
