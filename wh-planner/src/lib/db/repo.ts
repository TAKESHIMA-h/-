/**
 * データ操作（リポジトリ層）。画面からは必ずここを通して保存する。
 * - 書き込み時に updatedAt を更新し、削除は論理削除にする（将来の差分同期のため）。
 * - 金額・日付・口座の妥当性をここで検証する。
 */
import type {
  Account,
  AccountKind,
  CalendarEvent,
  CalendarOverride,
  CalendarRule,
  DailyBudgetConfig,
  DailyBudgetKey,
  ExpenseCategory,
  FixedCost,
  Fund,
  IncomeSource,
  ISODate,
  Settings,
  Subscription,
  Transaction,
} from "../types";
import { DAILY_BUDGET_KEYS } from "../types";
import { getDB, type AppDB } from "./db";
import {
  cloneDailyBudgets,
  createDefaultSettings,
  makeAccount,
  makeDefaultCalendarRules,
  makeDefaultFunds,
  makeTransaction,
  newId,
  normalizeRecurring,
  nowTs,
} from "../defaults";
import { addDays, addMonths, dateInMonth, dayOf, isValidISODate, monthOf } from "../calc/dates";
import { buildPlannedTx, plannedId } from "../calc/fixedCosts";
import { planScheduleChanges } from "../calc/schedule";
import { loadAppData } from "./load";
import { validateAllocation } from "../calc/funds";
import { assetSummary } from "../calc/ledger";
import { defaultSimulation } from "../calc/simulation";
import { DEFAULT_DAILY_BUDGETS, DEFAULT_KIND_BY_SOURCE } from "../constants";

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

const db = (): AppDB => getDB();

// ---------------------------------------------------------------- 設定

export async function loadSettings(d: AppDB = db()): Promise<Settings | undefined> {
  return d.settings.get("settings");
}

export async function updateSettings(patch: Partial<Omit<Settings, "id">>, d: AppDB = db()) {
  const cur = (await d.settings.get("settings")) ?? createDefaultSettings();
  await d.settings.put({ ...cur, ...patch, id: "settings", updatedAt: nowTs() });
}

// ---------------------------------------------------------------- 日次予算

/** 日次予算を検証し、日次予算で管理するカテゴリーをカテゴリー予算から外した設定項目を返す */
function dailyBudgetFields(
  cfg: Record<DailyBudgetKey, DailyBudgetConfig>,
  categoryBudgets: Partial<Record<ExpenseCategory, number>>,
): Pick<Settings, "dailyBudgets" | "categoryBudgets"> {
  const seen = new Set<ExpenseCategory>();
  for (const k of DAILY_BUDGET_KEYS) {
    const c = cfg[k];
    assertAmount(c.dailyAmount, "1日あたりの予算", true);
    assertAmount(c.monthlyAmount, "月間予算", true);
    for (const cat of c.categories) {
      if (seen.has(cat)) throw new ValidationError("同じカテゴリーを食費と交際費の両方に入れることはできません");
      seen.add(cat);
    }
  }
  const dailyBudgets = cloneDailyBudgets(cfg);
  const rest = Object.fromEntries(Object.entries(categoryBudgets).filter(([c]) => !seen.has(c as ExpenseCategory)));
  return { dailyBudgets, categoryBudgets: rest };
}

/** 日次予算の設定を保存する（記録はそのままで、繰越額は記録から計算し直される） */
export async function saveDailyBudgets(cfg: Record<DailyBudgetKey, DailyBudgetConfig>, d: AppDB = db()) {
  const cur = (await loadSettings(d)) ?? createDefaultSettings();
  await updateSettings(dailyBudgetFields(cfg, cur.categoryBudgets), d);
}

export interface BudgetSettingsInput {
  livingBudget: number;
  monthlyAllowance: number;
  categoryBudgets: Partial<Record<ExpenseCategory, number>>;
  excludedFromLivingBudget: ExpenseCategory[];
  dailyBudgets: Record<DailyBudgetKey, DailyBudgetConfig>;
}

/** 月間予算の画面の「予算を保存」：生活予算・カテゴリー予算・日次予算をまとめて保存する */
export async function saveBudgetSettings(input: BudgetSettingsInput, d: AppDB = db()) {
  assertAmount(input.livingBudget, "生活予算", true);
  assertAmount(input.monthlyAllowance, "仕送り", true);
  for (const v of Object.values(input.categoryBudgets)) assertAmount(v ?? 0, "カテゴリーの予算", true);
  const cur = (await loadSettings(d)) ?? createDefaultSettings();
  await updateSettings(
    {
      livingBudget: input.livingBudget,
      monthlyAllowance: input.monthlyAllowance,
      incomePlan: { ...cur.incomePlan, allowance: input.monthlyAllowance },
      excludedFromLivingBudget: [...input.excludedFromLivingBudget],
      ...dailyBudgetFields(input.dailyBudgets, input.categoryBudgets),
    },
    d,
  );
}

/** 収入目標（収入源ごとの月額）と「予定がない月は目標額で見込む」を保存する。仕送りの目標は monthlyAllowance にも入れる */
export async function saveIncomePlan(
  plan: Record<IncomeSource, number>,
  fallback: Record<IncomeSource, boolean>,
  idealGoalAmount: number | null,
  d: AppDB = db(),
) {
  for (const v of Object.values(plan)) assertAmount(v, "収入目標", true);
  const cur = (await loadSettings(d)) ?? createDefaultSettings();
  if (idealGoalAmount !== null) {
    assertAmount(idealGoalAmount, "理想の目標額", true);
    if (idealGoalAmount > 0 && idealGoalAmount < cur.goal.amount) throw new ValidationError("理想の目標額は最低目標以上にしてください");
  }
  await updateSettings(
    {
      incomePlan: { ...plan },
      incomePlanFallback: { ...fallback },
      monthlyAllowance: plan.allowance,
      goal: { ...cur.goal, idealAmount: idealGoalAmount && idealGoalAmount > 0 ? idealGoalAmount : cur.goal.amount },
    },
    d,
  );
}

// ---------------------------------------------------------------- 初期設定

export interface SetupInput {
  today: ISODate;
  departureDate: ISODate;
  goalAmount: number;
  goalStartMonth: string;
  goalEndMonth: string;
  postReturnFund: number;
  preDepartureTotalGoal: number | null;
  monthlyAllowance: number;
  livingBudget: number;
  categoryBudgets: Partial<Record<ExpenseCategory, number>>;
  /** 食費・交際費の日次予算（省略時は初期値） */
  dailyBudgets?: Record<DailyBudgetKey, DailyBudgetConfig>;
  incomeThreshold: number;
  accounts: { name: string; kind: AccountKind; balance: number; isSavings: boolean }[];
  fixedCosts: {
    name: string;
    category: ExpenseCategory;
    amount: number;
    dayOfMonth: number;
    /** 記録開始前に今月分を支払い済み */
    paidThisMonth: boolean;
    /** 予定日に予定額のまま確定する（省略時は家賃だけ） */
    autoConfirm?: boolean;
  }[];
  /** 仕送りの入金日（省略時は1日）。仕送りは固定収入として登録する */
  allowanceDay?: number;
  /** 収入源ごとの月の収入目標（省略時は初期値。仕送りは monthlyAllowance） */
  incomePlan?: Partial<Record<IncomeSource, number>>;
  /** 理想の貯金目標（省略時は 120万円か最低目標の大きいほう） */
  idealGoalAmount?: number | null;
  /** 記録開始前の今月分（任意）。開始日より前の日付で記録し、残高には反映しない */
  thisMonth: {
    allowanceReceived: number;
    workIncome: number;
    workSource: IncomeSource;
    livingSpent: number;
  };
}

function assertAmount(n: number, label: string, allowZero = false) {
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || (!allowZero && n === 0)) {
    throw new ValidationError(`${label}は${allowZero ? "0以上" : "1円以上"}の整数で入力してください`);
  }
}

/** 毎月くり返す固定収支の初期値 */
const MONTHLY = { frequency: "monthly", interval: 1, intervalUnit: "month", startDate: null, endDate: null } as const;

export async function completeSetup(input: SetupInput, d: AppDB = db()) {
  if (!isValidISODate(input.today) || !isValidISODate(input.departureDate)) {
    throw new ValidationError("日付が正しくありません");
  }
  if (input.goalStartMonth > input.goalEndMonth) throw new ValidationError("目標期間の開始月と終了月を確認してください");
  assertAmount(input.goalAmount, "貯金目標");
  for (const a of input.accounts) {
    if (!Number.isInteger(a.balance)) throw new ValidationError(`${a.name}の残高は整数で入力してください`);
  }
  const now = nowTs();
  const month = monthOf(input.today);
  const before = addDays(input.today, -1);
  const canBackfill = dayOf(input.today) > 1;

  const accounts = input.accounts.map((a, i) =>
    makeAccount(
      { name: a.name, kind: a.kind, openingBalance: a.balance, openingDate: input.today, isSavings: a.isSavings, sortOrder: i },
      now,
    ),
  );
  const main = accounts.find((a) => a.kind === "bank_main") ?? accounts[0];
  const cash = accounts.find((a) => a.kind === "cash") ?? main;

  const base = createDefaultSettings(now);
  const settings: Settings = {
    ...base,
    setupCompleted: true,
    setupDate: input.today,
    departureDate: input.departureDate,
    goal: {
      amount: input.goalAmount,
      idealAmount: input.idealGoalAmount ?? Math.max(base.goal.idealAmount ?? 0, input.goalAmount),
      startMonth: input.goalStartMonth,
      endMonth: input.goalEndMonth,
    },
    incomePlan: { ...base.incomePlan, ...(input.incomePlan ?? {}), allowance: input.monthlyAllowance },
    postReturnFund: input.postReturnFund,
    preDepartureTotalGoal: input.preDepartureTotalGoal,
    monthlyAllowance: input.monthlyAllowance,
    livingBudget: input.livingBudget,
    ...dailyBudgetFields(input.dailyBudgets ?? DEFAULT_DAILY_BUDGETS, input.categoryBudgets),
    incomeThresholds: base.incomeThresholds.map((t) => ({ ...t, amount: input.incomeThreshold })),
    simulation: defaultSimulation({
      monthlyAllowance: input.monthlyAllowance,
      livingBudget: input.livingBudget,
      monthlyWorkTarget: Math.round(input.goalAmount / 12),
    }),
    defaultExpenseAccountId: cash?.id ?? null,
    defaultIncomeAccount: {
      fishing_port: cash?.id,
      lalacoop: main?.id,
      uber_eats: main?.id,
      other_job: main?.id,
      allowance: main?.id,
      other: main?.id,
    },
  };
  if (input.idealGoalAmount != null && input.idealGoalAmount < input.goalAmount) {
    throw new ValidationError("理想の目標は最低目標以上にしてください");
  }

  const fixedPairs = input.fixedCosts
    .filter((f) => f.amount > 0)
    .map((f) => ({
      input: f,
      fc: {
        id: newId(),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        name: f.name,
        category: f.category,
        amount: f.amount,
        dayOfMonth: f.dayOfMonth,
        accountId: main?.id ?? "",
        startMonth: month,
        endMonth: null,
        active: true,
        ...MONTHLY,
        type: "expense",
        incomeSource: null,
        incomeKind: null,
        variable: ["electricity", "water", "gas"].includes(f.category),
        autoConfirm: f.autoConfirm ?? f.category === "rent",
        autoConfirmFrom: input.today,
        memo: "",
      } satisfies FixedCost,
    }));
  const fixedCosts: FixedCost[] = fixedPairs.map((p) => p.fc);

  // 仕送りは固定収入として登録する。今月分を受け取り済み、または入金日が過ぎていれば来月から
  if (input.monthlyAllowance > 0 && main) {
    const day = Math.min(31, Math.max(1, Math.floor(input.allowanceDay ?? 1)));
    const received = input.thisMonth.allowanceReceived > 0 || dateInMonth(month, day) < input.today;
    fixedCosts.push({
      ...MONTHLY,
      id: newId(),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      name: "仕送り",
      type: "income",
      incomeSource: "allowance",
      incomeKind: "allowance",
      category: "other",
      amount: input.monthlyAllowance,
      dayOfMonth: day,
      accountId: main.id,
      startMonth: received ? addMonths(month, 1) : month,
      endMonth: null,
      active: true,
      variable: false,
      autoConfirm: true,
      autoConfirmFrom: input.today,
      memo: "",
    });
  }
  const calendarRules = makeDefaultCalendarRules({ cash: cash?.id ?? null, main: main?.id ?? null }, now);

  const txs: Transaction[] = [];
  if (canBackfill) {
    for (const { input: f, fc } of fixedPairs) {
      if (!f.paidThisMonth) continue;
      const due = dateInMonth(month, f.dayOfMonth);
      txs.push({
        ...buildPlannedTx(fc, month, now),
        status: "confirmed",
        date: due < input.today ? due : before,
        memo: `${fc.name}（記録開始前に支払済み）`,
      });
    }
    const t = input.thisMonth;
    if (t.allowanceReceived > 0 && main) {
      txs.push(
        makeTransaction(
          {
            type: "income",
            date: before,
            amount: t.allowanceReceived,
            accountId: main.id,
            incomeSource: "allowance",
            incomeKind: "allowance",
            memo: "記録開始前に受取済み",
          },
          now,
        ),
      );
    }
    if (t.workIncome > 0 && main) {
      txs.push(
        makeTransaction(
          {
            type: "income",
            date: before,
            amount: t.workIncome,
            accountId: (t.workSource === "fishing_port" ? cash : main).id,
            incomeSource: t.workSource,
            incomeKind: DEFAULT_KIND_BY_SOURCE[t.workSource],
            memo: "記録開始前の今月分（概算）",
          },
          now,
        ),
      );
    }
    if (t.livingSpent > 0 && cash) {
      txs.push(
        makeTransaction(
          {
            type: "expense",
            date: before,
            amount: t.livingSpent,
            accountId: cash.id,
            category: "other",
            memo: "記録開始前の今月の生活費（概算）",
          },
          now,
        ),
      );
    }
  }

  // 固定収支の予定も同じトランザクションで登録する。
  // 別に登録すると、設定だけ保存された一瞬に未払いの予定なしの金額が表示されてしまう。
  const planned = planScheduleChanges(
    { settings, accounts, transactions: txs, fixedCosts, subscriptions: [], calendarRules, calendarEvents: [], calendarOverrides: [] },
    input.today,
    now,
  );
  const byId = new Map([...txs, ...planned].map((t) => [t.id, t]));

  await d.transaction("rw", [d.settings, d.accounts, d.fixedCosts, d.funds, d.transactions, d.calendarRules], async () => {
    await d.settings.put(settings);
    await d.accounts.bulkPut(accounts);
    await d.fixedCosts.bulkPut(fixedCosts);
    await d.funds.bulkPut(makeDefaultFunds(input.postReturnFund, now));
    await d.calendarRules.bulkPut(calendarRules);
    await d.transactions.bulkPut([...byId.values()]);
  });
}

// ---------------------------------------------------------------- 予定の自動登録

/**
 * 固定収支・サブスク・カレンダーの予定から、予定の収入・支出を作り直す（何度呼んでも重複しない）。
 * 自動確定の設定がある予定は、予定日が来たら確定する。書き込んだ件数を返す。
 */
export async function syncSchedule(today: ISODate, d: AppDB = db()): Promise<number> {
  const settings = await d.settings.get("settings");
  if (!settings?.setupCompleted || !settings.setupDate) return 0;
  return d.transaction(
    "rw",
    [d.settings, d.accounts, d.transactions, d.fixedCosts, d.funds, d.subscriptions, d.calendarRules, d.calendarEvents, d.calendarOverrides],
    async () => {
      const data = await loadAppData(d);
      if (!data.settings) return 0;
      const changes = planScheduleChanges({ ...data, settings: data.settings }, today, nowTs());
      if (changes.length) await d.transactions.bulkPut(changes);
      return changes.length;
    },
  );
}

/** 互換用の別名（v2 までは固定費の予定支出だけを作っていた） */
export const ensurePlannedFixedCosts = syncSchedule;

// ---------------------------------------------------------------- 取引

export type TransactionInput = Pick<Transaction, "type" | "date" | "amount" | "accountId"> &
  Partial<
    Pick<
      Transaction,
      | "toAccountId"
      | "incomeSource"
      | "incomeKind"
      | "hours"
      | "withheld"
      | "category"
      | "businessSource"
      | "memo"
    >
  >;

async function validateTx(t: TransactionInput, d: AppDB) {
  if (!isValidISODate(t.date)) throw new ValidationError("日付を正しく入力してください");
  if (t.type === "adjustment") {
    if (!Number.isInteger(t.amount) || t.amount === 0) throw new ValidationError("調整額を入力してください");
  } else {
    assertAmount(t.amount, "金額");
  }
  const acc = await d.accounts.get(t.accountId);
  if (!acc || acc.deletedAt) throw new ValidationError("口座を選択してください");
  if (t.type === "transfer") {
    if (!t.toAccountId) throw new ValidationError("移動先の口座を選択してください");
    if (t.toAccountId === t.accountId) throw new ValidationError("移動元と移動先が同じです");
    const to = await d.accounts.get(t.toAccountId);
    if (!to || to.deletedAt) throw new ValidationError("移動先の口座が見つかりません");
  }
  if (t.type === "income" && !t.incomeSource) throw new ValidationError("収入源を選択してください");
  if (t.type === "expense" && !t.category) throw new ValidationError("カテゴリーを選択してください");
  if (t.hours != null && (!Number.isFinite(t.hours) || t.hours < 0 || t.hours > 744)) {
    throw new ValidationError("勤務時間を確認してください");
  }
  if (t.withheld != null) assertAmount(t.withheld, "源泉徴収などの差引額", true);
}

/** 種類に関係ない項目を消して整える */
function normalize(t: TransactionInput): TransactionInput {
  const base = { type: t.type, date: t.date, amount: t.amount, accountId: t.accountId, memo: (t.memo ?? "").trim() };
  switch (t.type) {
    case "income":
      return {
        ...base,
        incomeSource: t.incomeSource ?? "other",
        incomeKind: t.incomeKind ?? DEFAULT_KIND_BY_SOURCE[t.incomeSource ?? "other"],
        hours: t.hours ?? null,
        withheld: t.withheld ?? null,
        toAccountId: null,
        category: null,
        businessSource: null,
      };
    case "expense":
      return {
        ...base,
        category: t.category ?? "other",
        businessSource: t.businessSource ?? null,
        toAccountId: null,
        incomeSource: null,
        incomeKind: null,
        hours: null,
        withheld: null,
      };
    default:
      return {
        ...base,
        toAccountId: t.type === "transfer" ? (t.toAccountId ?? null) : null,
        incomeSource: null,
        incomeKind: null,
        hours: null,
        withheld: null,
        category: null,
        businessSource: null,
      };
  }
}

export async function addTransaction(input: TransactionInput, d: AppDB = db()): Promise<Transaction> {
  const t = normalize(input);
  await validateTx(t, d);
  const tx = makeTransaction({ ...t, status: "confirmed" });
  await d.transactions.add(tx);
  return tx;
}

/**
 * 予定の収入・支出を、入力した内容で確定する。新しいレコードは作らない（二重計上防止）。
 * 予定額・予定日は plannedAmount / plannedDate に残し、予定と実績の差を出せるようにする。
 */
export async function confirmPlanned(
  id: string,
  patch: Partial<TransactionInput> = {},
  d: AppDB = db(),
): Promise<Transaction> {
  const cur = await d.transactions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("予定が見つかりません");
  const merged = normalize({ ...cur, ...patch, type: cur.type } as TransactionInput);
  await validateTx(merged, d);
  const next: Transaction = {
    ...cur,
    ...merged,
    status: "confirmed",
    fixedCostId: cur.fixedCostId,
    period: cur.period,
    plannedAmount: cur.plannedAmount ?? cur.amount,
    plannedDate: cur.plannedDate ?? cur.date,
    autoConfirmed: false,
    updatedAt: nowTs(),
  } as Transaction;
  await d.transactions.put(next);
  return next;
}

/** 予定のまま、金額・日付・口座などを直す（元の設定が変わっても上書きされなくなる） */
export async function updatePlanned(
  id: string,
  patch: Partial<Pick<Transaction, "amount" | "date" | "accountId" | "memo">>,
  d: AppDB = db(),
) {
  const cur = await d.transactions.get(id);
  if (!cur || cur.deletedAt || cur.status !== "planned") throw new ValidationError("予定が見つかりません");
  const merged = normalize({ ...cur, ...patch } as TransactionInput);
  await validateTx(merged, d);
  await d.transactions.put({ ...cur, ...merged, userEdited: true, updatedAt: nowTs() } as Transaction);
}

/**
 * 予定と、別に記録した実績（手入力・CSV 取り込み）を照合する。
 * 予定のレコードを実績の内容で確定し、実績のレコードは削除済みにする（1件にまとめて二重計上を防ぐ）。
 */
export async function mergeIntoPlanned(plannedTxId: string, actualTxId: string, d: AppDB = db()): Promise<Transaction> {
  return d.transaction("rw", [d.transactions], async () => {
    const p = await d.transactions.get(plannedTxId);
    const a = await d.transactions.get(actualTxId);
    if (!p || p.deletedAt || p.status !== "planned") throw new ValidationError("予定が見つかりません");
    if (!a || a.deletedAt || a.status !== "confirmed") throw new ValidationError("実績の記録が見つかりません");
    if (p.type !== a.type) throw new ValidationError("収入と支出は照合できません");
    const now = nowTs();
    const next: Transaction = {
      ...p,
      status: "confirmed",
      date: a.date,
      amount: a.amount,
      accountId: a.accountId,
      incomeSource: p.type === "income" ? (a.incomeSource ?? p.incomeSource) : null,
      incomeKind: p.type === "income" ? (a.incomeKind ?? p.incomeKind) : null,
      hours: a.hours ?? p.hours,
      withheld: a.withheld ?? p.withheld,
      category: p.type === "expense" ? (a.category ?? p.category) : null,
      businessSource: a.businessSource ?? p.businessSource,
      memo: a.memo && a.memo !== p.memo ? `${p.memo}／${a.memo}` : p.memo,
      importKey: a.importKey ?? p.importKey ?? null,
      plannedAmount: p.plannedAmount ?? p.amount,
      plannedDate: p.plannedDate ?? p.date,
      autoConfirmed: false,
      updatedAt: now,
    };
    await d.transactions.bulkPut([next, { ...a, deletedAt: now, mergedInto: p.id, updatedAt: now }]);
    return next;
  });
}

export async function updateTransaction(id: string, patch: Partial<TransactionInput>, d: AppDB = db()) {
  const cur = await d.transactions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("取引が見つかりません");
  const merged = normalize({ ...cur, ...patch } as TransactionInput);
  await validateTx(merged, d);
  await d.transactions.put({ ...cur, ...merged, updatedAt: nowTs() } as Transaction);
}

export async function deleteTransaction(id: string, d: AppDB = db()) {
  const now = nowTs();
  await d.transactions.update(id, { deletedAt: now, updatedAt: now });
}

/**
 * 確定済みの予定（固定収支・サブスク・カレンダー）を「未確定の予定」に戻す（金額・日付は予定のとき）。
 * 自動確定の設定があっても、戻した予定は自動では確定しない。照合でまとめた実績は別の記録に戻す。
 */
export async function revertToPlanned(id: string, d: AppDB = db()) {
  await d.transaction("rw", [d.transactions, d.fixedCosts], async () => {
    const cur = await d.transactions.get(id);
    if (!cur || (!cur.fixedCostId && !cur.subscriptionId && !cur.calendarRuleId)) throw new ValidationError("予定から作った記録ではありません");
    let amount = cur.plannedAmount ?? cur.amount;
    let date = cur.plannedDate ?? cur.date;
    if (cur.plannedAmount == null && cur.fixedCostId && cur.period) {
      const fc = await d.fixedCosts.get(cur.fixedCostId);
      if (fc && !fc.deletedAt) amount = fc.amount;
      if (fc) date = dateInMonth(cur.period, fc.dayOfMonth);
    }
    const now = nowTs();
    const merged = await d.transactions.where("importKey").anyOf(cur.importKey ? [cur.importKey] : []).toArray();
    const restore = merged.filter((t) => t.mergedInto === cur.id);
    await d.transactions.bulkPut([
      { ...cur, status: "planned", amount, date, deletedAt: null, autoConfirmed: false, holdAutoConfirm: true, importKey: restore.length ? null : cur.importKey, updatedAt: now },
      ...restore.map((t) => ({ ...t, deletedAt: null, mergedInto: null, updatedAt: now })),
    ]);
  });
}

/** 論理削除した取引を戻す */
export async function restoreTransaction(id: string, d: AppDB = db()) {
  await d.transactions.update(id, { deletedAt: null, updatedAt: nowTs() });
}

// ---------------------------------------------------------------- 口座

export async function addAccount(
  p: { name: string; kind: AccountKind; openingBalance: number; openingDate: ISODate; isSavings: boolean },
  d: AppDB = db(),
) {
  if (!p.name.trim()) throw new ValidationError("口座名を入力してください");
  if (!Number.isInteger(p.openingBalance)) throw new ValidationError("残高は整数で入力してください");
  const count = await d.accounts.count();
  const a = makeAccount({ ...p, name: p.name.trim(), sortOrder: count });
  await d.accounts.add(a);
  return a;
}

export async function updateAccount(id: string, patch: Partial<Pick<Account, "name" | "kind" | "isSavings" | "archived" | "openingBalance" | "sortOrder">>, d: AppDB = db()) {
  if (patch.name !== undefined && !patch.name.trim()) throw new ValidationError("口座名を入力してください");
  await d.accounts.update(id, { ...patch, updatedAt: nowTs() });
}

/** 口座の残高を実際の残高に合わせる（差額を「残高調整」として記録。収支には含めない） */
export async function adjustAccountBalance(accountId: string, actual: number, today: ISODate, d: AppDB = db()) {
  if (!Number.isInteger(actual)) throw new ValidationError("残高は整数で入力してください");
  const [accounts, txs] = await Promise.all([d.accounts.toArray(), d.transactions.toArray()]);
  const cur = assetSummary(accounts, txs, today).byAccount[accountId] ?? 0;
  const diff = actual - cur;
  if (diff === 0) return null;
  const tx = makeTransaction({ type: "adjustment", date: today, amount: diff, accountId, memo: "残高調整" });
  await d.transactions.add(tx);
  return tx;
}

export async function deleteAccount(id: string, d: AppDB = db()) {
  const used = await d.transactions
    .filter((t) => t.deletedAt === null && (t.accountId === id || t.toAccountId === id))
    .count();
  if (used > 0) {
    // 記録がある口座は残高計算のため削除せず、非表示（アーカイブ）にする
    await updateAccount(id, { archived: true }, d);
    return "archived" as const;
  }
  const now = nowTs();
  await d.accounts.update(id, { deletedAt: now, updatedAt: now });
  return "deleted" as const;
}

// ---------------------------------------------------------------- 固定収支

/** 固定収支の入力。v2 までの固定費の項目は必須、v3 で増えた項目は省略可（省略時は毎月の支出） */
export type FixedCostInput = Pick<FixedCost, "name" | "category" | "amount" | "dayOfMonth" | "accountId" | "startMonth" | "endMonth" | "active"> &
  Partial<
    Pick<
      FixedCost,
      | "type"
      | "incomeSource"
      | "incomeKind"
      | "frequency"
      | "interval"
      | "intervalUnit"
      | "startDate"
      | "endDate"
      | "variable"
      | "autoConfirm"
      | "memo"
    >
  >;
export type RecurringInput = FixedCostInput;

function validateFixed(p: FixedCostInput) {
  if (!p.name.trim()) throw new ValidationError("名前を入力してください");
  assertAmount(p.amount, "金額");
  if (!Number.isInteger(p.dayOfMonth) || p.dayOfMonth < 1 || p.dayOfMonth > 31) throw new ValidationError("支払日は1〜31で入力してください");
  if (p.endMonth && p.endMonth < p.startMonth) throw new ValidationError("終了月は開始月以降にしてください");
  if (p.startDate != null && !isValidISODate(p.startDate)) throw new ValidationError("開始日を正しく入力してください");
  if (p.endDate != null && !isValidISODate(p.endDate)) throw new ValidationError("終了日を正しく入力してください");
  if (p.startDate && p.endDate && p.endDate < p.startDate) throw new ValidationError("終了日は開始日以降にしてください");
  if (p.frequency === "custom" && (!Number.isInteger(p.interval) || (p.interval ?? 0) < 1 || (p.interval ?? 0) > 365)) {
    throw new ValidationError("くり返しの間隔は1〜365で入力してください");
  }
  if ((p.frequency === "daily" || p.frequency === "weekly" || (p.frequency === "custom" && (p.intervalUnit === "day" || p.intervalUnit === "week"))) && !p.startDate) {
    throw new ValidationError("毎日・毎週のくり返しは開始日を入力してください");
  }
  if (p.type === "income" && !p.incomeSource) throw new ValidationError("収入源を選択してください");
}

function cleanFixed(p: FixedCostInput): FixedCostInput {
  const income = p.type === "income";
  const startDate = p.startDate || null;
  return {
    ...p,
    name: p.name.trim(),
    memo: (p.memo ?? "").trim(),
    incomeSource: income ? (p.incomeSource ?? "other") : null,
    incomeKind: income ? (p.incomeKind ?? DEFAULT_KIND_BY_SOURCE[p.incomeSource ?? "other"]) : null,
    startDate,
    endDate: p.endDate || null,
    // 開始日があれば開始月もそれに合わせる（月単位のくり返しの基準）
    startMonth: startDate ? monthOf(startDate) : p.startMonth,
  };
}

export async function addFixedCost(p: FixedCostInput, today: ISODate, d: AppDB = db()) {
  const input = cleanFixed(p);
  validateFixed(input);
  const now = nowTs();
  const fc: FixedCost = normalizeRecurring({
    ...input,
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    autoConfirmFrom: input.autoConfirm ? today : null,
  });
  await d.fixedCosts.add(fc);
  await syncSchedule(today, d);
  return fc;
}

/** 固定収支を変更する。まだ確定していない今月以降の予定に反映する（確定済みの記録は変えない） */
export async function updateFixedCost(id: string, p: FixedCostInput, today: ISODate, d: AppDB = db()) {
  const input = cleanFixed(p);
  validateFixed(input);
  const cur = await d.fixedCosts.get(id);
  if (!cur) throw new ValidationError("固定収支が見つかりません");
  const turnedOn = !!input.autoConfirm && !cur.autoConfirm;
  const next: FixedCost = normalizeRecurring({
    ...cur,
    ...input,
    autoConfirmFrom: input.autoConfirm ? (turnedOn ? today : (cur.autoConfirmFrom ?? today)) : null,
    updatedAt: nowTs(),
  });
  await d.fixedCosts.put(next);
  await syncSchedule(today, d);
}

/** 固定収支を削除。今月以降の未確定の予定も取り消す（確定済みの記録は残す） */
export async function deleteFixedCost(id: string, today: ISODate, d: AppDB = db()) {
  const now = nowTs();
  await d.transaction("rw", [d.fixedCosts, d.transactions], async () => {
    await d.fixedCosts.update(id, { deletedAt: now, updatedAt: now });
    const txs = await d.transactions.where("fixedCostId").equals(id).toArray();
    const month = monthOf(today);
    const toCancel = txs.filter((t) => t.status === "planned" && t.deletedAt === null && (t.period ?? monthOf(t.date)) >= month);
    if (toCancel.length) await d.transactions.bulkPut(toCancel.map((t) => ({ ...t, deletedAt: now, updatedAt: now })));
  });
}

// ---------------------------------------------------------------- サブスク

export type SubscriptionInput = Pick<
  Subscription,
  "name" | "price" | "billing" | "startDate" | "nextRenewalDate" | "accountId" | "category" | "autoRenew" | "budgetMode" | "autoConfirm" | "memo"
>;

function validateSubscription(p: SubscriptionInput) {
  if (!p.name.trim()) throw new ValidationError("サービス名を入力してください");
  assertAmount(p.price, "料金");
  if (!isValidISODate(p.startDate)) throw new ValidationError("契約開始日を正しく入力してください");
  if (!isValidISODate(p.nextRenewalDate)) throw new ValidationError("次回更新日を正しく入力してください");
  if (p.nextRenewalDate < p.startDate) throw new ValidationError("次回更新日は契約開始日以降にしてください");
  if (!p.accountId) throw new ValidationError("支払い方法を選択してください");
}

export async function addSubscription(p: SubscriptionInput, today: ISODate, d: AppDB = db()) {
  validateSubscription(p);
  const now = nowTs();
  const sub: Subscription = {
    ...p,
    name: p.name.trim(),
    memo: p.memo.trim(),
    id: newId(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    status: "active",
    cancelledAt: null,
    autoConfirmFrom: p.autoConfirm ? today : null,
  };
  await d.subscriptions.add(sub);
  await syncSchedule(today, d);
  return sub;
}

export async function updateSubscription(id: string, p: SubscriptionInput, today: ISODate, d: AppDB = db()) {
  validateSubscription(p);
  const cur = await d.subscriptions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("サブスクが見つかりません");
  const turnedOn = p.autoConfirm && !cur.autoConfirm;
  await d.subscriptions.put({
    ...cur,
    ...p,
    name: p.name.trim(),
    memo: p.memo.trim(),
    autoConfirmFrom: p.autoConfirm ? (turnedOn ? today : (cur.autoConfirmFrom ?? today)) : null,
    updatedAt: nowTs(),
  });
  await syncSchedule(today, d);
}

/** 解約する。解約日以降の引き落とし予定を取り消す（これまでの支払いの記録は残す） */
export async function cancelSubscription(id: string, cancelledAt: ISODate, today: ISODate, d: AppDB = db()) {
  if (!isValidISODate(cancelledAt)) throw new ValidationError("解約日を正しく入力してください");
  const cur = await d.subscriptions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("サブスクが見つかりません");
  const now = nowTs();
  await d.transaction("rw", [d.subscriptions, d.transactions], async () => {
    await d.subscriptions.put({ ...cur, status: "cancelled", cancelledAt, updatedAt: now });
    const txs = await d.transactions.where("subscriptionId").equals(id).toArray();
    const cancel = txs.filter((t) => t.deletedAt === null && t.status === "planned" && t.date >= cancelledAt);
    if (cancel.length) await d.transactions.bulkPut(cancel.map((t) => ({ ...t, deletedAt: now, updatedAt: now })));
  });
  await syncSchedule(today, d);
}

/** 解約を取り消す（再開） */
export async function resumeSubscription(id: string, nextRenewalDate: ISODate, today: ISODate, d: AppDB = db()) {
  if (!isValidISODate(nextRenewalDate)) throw new ValidationError("次回更新日を正しく入力してください");
  const cur = await d.subscriptions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("サブスクが見つかりません");
  await d.subscriptions.put({ ...cur, status: "active", cancelledAt: null, nextRenewalDate, updatedAt: nowTs() });
  await syncSchedule(today, d);
}

/** サブスクを一覧から削除する。未確定の予定は取り消し、支払いの記録は残す */
export async function deleteSubscription(id: string, today: ISODate, d: AppDB = db()) {
  const now = nowTs();
  await d.transaction("rw", [d.subscriptions, d.transactions], async () => {
    await d.subscriptions.update(id, { deletedAt: now, updatedAt: now });
    const txs = await d.transactions.where("subscriptionId").equals(id).toArray();
    const cancel = txs.filter((t) => t.deletedAt === null && t.status === "planned" && t.date >= today);
    if (cancel.length) await d.transactions.bulkPut(cancel.map((t) => ({ ...t, deletedAt: now, updatedAt: now })));
  });
  await syncSchedule(today, d);
}

// ---------------------------------------------------------------- カレンダー連携

export type CalendarRuleInput = Omit<CalendarRule, "id" | "createdAt" | "updatedAt" | "deletedAt" | "autoConfirmFrom">;

function validateRule(p: CalendarRuleInput) {
  if (!p.name.trim()) throw new ValidationError("ルール名を入力してください");
  if (!p.pattern.trim()) throw new ValidationError("予定名（キーワード）を入力してください");
  if (p.type === "income" && !p.incomeSource) throw new ValidationError("収入源を選択してください");
  if (p.type === "expense" && !p.category) throw new ValidationError("カテゴリーを選択してください");
  assertAmount(p.fixedAmount, "1回あたりの金額", true);
  assertAmount(p.hourlyRate, "時給", true);
  assertAmount(p.unpaidBreakMinutes, "休憩時間", true);
  if (!Number.isFinite(p.allDayHours) || p.allDayHours < 0 || p.allDayHours > 24) throw new ValidationError("終日の予定の時間は0〜24で入力してください");
  if (!Number.isFinite(p.priority)) throw new ValidationError("優先順位を入力してください");
  const pd = p.payday;
  if (pd.mode === "monthly") {
    if (!Number.isInteger(pd.closingDay) || pd.closingDay < 0 || pd.closingDay > 31) throw new ValidationError("締め日は0（月末）〜31で入力してください");
    if (!Number.isInteger(pd.payDay) || pd.payDay < 1 || pd.payDay > 31) throw new ValidationError("支払日は1〜31で入力してください");
    if (!Number.isInteger(pd.monthOffset) || pd.monthOffset < 0 || pd.monthOffset > 3) throw new ValidationError("支払月は0〜3か月後で入力してください");
  }
  if (pd.mode === "weekly" && !(Number.isInteger(pd.weekday) && pd.weekday >= 0 && pd.weekday <= 6)) throw new ValidationError("支払いの曜日を選択してください");
}

function cleanRule(p: CalendarRuleInput): CalendarRuleInput {
  const income = p.type === "income";
  return {
    ...p,
    name: p.name.trim(),
    pattern: p.pattern.trim(),
    memo: p.memo.trim(),
    incomeSource: income ? p.incomeSource : null,
    incomeKind: income ? (p.incomeKind ?? DEFAULT_KIND_BY_SOURCE[p.incomeSource ?? "other"]) : null,
    category: income ? null : p.category,
  };
}

export async function addCalendarRule(p: CalendarRuleInput, today: ISODate, d: AppDB = db()) {
  const input = cleanRule(p);
  validateRule(input);
  const now = nowTs();
  const rule: CalendarRule = { ...input, id: newId(), createdAt: now, updatedAt: now, deletedAt: null, autoConfirmFrom: input.autoConfirm ? today : null };
  await d.calendarRules.add(rule);
  await syncSchedule(today, d);
  return rule;
}

export async function updateCalendarRule(id: string, p: CalendarRuleInput, today: ISODate, d: AppDB = db()) {
  const input = cleanRule(p);
  validateRule(input);
  const cur = await d.calendarRules.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("ルールが見つかりません");
  const turnedOn = input.autoConfirm && !cur.autoConfirm;
  await d.calendarRules.put({
    ...cur,
    ...input,
    autoConfirmFrom: input.autoConfirm ? (turnedOn ? today : (cur.autoConfirmFrom ?? today)) : null,
    updatedAt: nowTs(),
  });
  await syncSchedule(today, d);
}

/** ルールの有効・無効だけを切り替える */
export async function setCalendarRuleEnabled(id: string, enabled: boolean, today: ISODate, d: AppDB = db()) {
  await d.calendarRules.update(id, { enabled, updatedAt: nowTs() });
  await syncSchedule(today, d);
}

/** ルールの優先順位を並べ替える（ids の順に 10, 20, 30…） */
export async function reorderCalendarRules(ids: string[], today: ISODate, d: AppDB = db()) {
  const now = nowTs();
  await d.transaction("rw", [d.calendarRules], async () => {
    for (const [i, id] of ids.entries()) await d.calendarRules.update(id, { priority: (i + 1) * 10, updatedAt: now });
  });
  await syncSchedule(today, d);
}

/** ルールを削除する。未確定の予定は取り消し、確定済みの記録は残す */
export async function deleteCalendarRule(id: string, today: ISODate, d: AppDB = db()) {
  const now = nowTs();
  await d.calendarRules.update(id, { deletedAt: now, updatedAt: now });
  await syncSchedule(today, d);
}

/** 予定ごとの金額の上書き・対象外（amount: null かつ excluded: false で解除） */
export async function setCalendarOverride(
  eventId: string,
  patch: { amount: number | null; excluded: boolean },
  today: ISODate,
  d: AppDB = db(),
) {
  if (patch.amount !== null) assertAmount(patch.amount, "金額", true);
  if (patch.amount === null && !patch.excluded) await d.calendarOverrides.delete(eventId);
  else await d.calendarOverrides.put({ id: eventId, amount: patch.amount, excluded: patch.excluded, updatedAt: nowTs() } satisfies CalendarOverride);
  await syncSchedule(today, d);
}

/**
 * カレンダーから読み込んだ予定を保存する。
 * 読み込んだ期間（from〜to）・カレンダーの予定を入れ替える（削除された予定は消え、期間外の古い予定は残す）。
 */
export async function replaceCalendarEvents(
  calendarIds: string[],
  range: { from: ISODate; to: ISODate },
  events: CalendarEvent[],
  d: AppDB = db(),
) {
  await d.transaction("rw", [d.calendarEvents], async () => {
    const old = await d.calendarEvents
      .where("startDate")
      .between(range.from, range.to, true, true)
      .filter((e) => calendarIds.includes(e.calendarId))
      .primaryKeys();
    const keep = new Set(events.map((e) => e.id));
    const remove = (old as string[]).filter((id) => !keep.has(id));
    if (remove.length) await d.calendarEvents.bulkDelete(remove);
    if (events.length) await d.calendarEvents.bulkPut(events);
  });
}

/** 連携を解除したときに、読み込んだ予定のコピーを消す（確定済みの記録は残る） */
export async function clearCalendarEvents(d: AppDB = db()) {
  await d.calendarEvents.clear();
}

// ---------------------------------------------------------------- 目的別資金

export async function setFundAllocation(fundId: string, amount: number, today: ISODate, d: AppDB = db()) {
  const [funds, accounts, txs] = await Promise.all([d.funds.toArray(), d.accounts.toArray(), d.transactions.toArray()]);
  const savings = assetSummary(accounts, txs, today).savings;
  const r = validateAllocation(funds, fundId, amount, savings);
  if (!r.ok) throw new ValidationError(r.message);
  await d.funds.update(fundId, { allocated: amount, updatedAt: nowTs() });
}

export async function updateFund(fundId: string, patch: Partial<Pick<Fund, "name" | "target">>, d: AppDB = db()) {
  if (patch.target !== undefined) assertAmount(patch.target, "目標額", true);
  if (patch.name !== undefined && !patch.name.trim()) throw new ValidationError("名前を入力してください");
  await d.funds.update(fundId, { ...patch, updatedAt: nowTs() });
}

export async function addFund(name: string, target: number, d: AppDB = db()) {
  if (!name.trim()) throw new ValidationError("名前を入力してください");
  assertAmount(target, "目標額", true);
  const now = nowTs();
  const count = await d.funds.count();
  const f: Fund = { id: newId(), createdAt: now, updatedAt: now, deletedAt: null, key: "custom", name: name.trim(), target, allocated: 0, sortOrder: count };
  await d.funds.add(f);
  return f;
}

export async function deleteFund(fundId: string, d: AppDB = db()) {
  const now = nowTs();
  await d.funds.update(fundId, { deletedAt: now, updatedAt: now, allocated: 0 });
}

/** 目標期間を変えずに、ある月の貯金目標を固定する（null で固定解除） */
export async function setMonthlyTargetOverride(month: string, amount: number | null, d: AppDB = db()) {
  const s = await loadSettings(d);
  if (!s) return;
  const next = { ...s.monthlyTargetOverrides };
  if (amount === null) delete next[month];
  else {
    assertAmount(amount, "目標額", true);
    next[month] = amount;
  }
  await updateSettings({ monthlyTargetOverrides: next }, d);
}

export { plannedId };

// ---------------------------------------------------------------- 銀行 CSV の取り込み

export interface BankImportRow {
  key: string;
  date: ISODate;
  /** 入金は正、出金は負 */
  amount: number;
  description: string;
  type: "income" | "expense" | "transfer";
  category: ExpenseCategory | null;
  incomeSource: IncomeSource | null;
  action: { kind: "new" } | { kind: "confirm"; plannedId: string } | { kind: "link"; txId: string };
  /** 分類を学習して次回から使う */
  learn?: { memoryKey: string };
}

export interface BankImportResult {
  added: number;
  confirmed: number;
  linked: number;
  skipped: number;
}

/**
 * 銀行の明細を取り込む（1回のトランザクションで全部、または何もしない）。
 * 予定と一致した明細は予定を確定し、手入力済みの記録と一致した明細はその記録に識別キーをつけるだけにする。
 */
export async function importBankRows(
  accountId: string,
  rows: BankImportRow[],
  opts: { cashAccountId: string | null; today: ISODate },
  d: AppDB = db(),
): Promise<BankImportResult> {
  const acc = await d.accounts.get(accountId);
  if (!acc || acc.deletedAt) throw new ValidationError("取り込む口座を選択してください");
  const now = nowTs();
  const result: BankImportResult = { added: 0, confirmed: 0, linked: 0, skipped: 0 };
  await d.transaction("rw", [d.transactions, d.settings], async () => {
    const memory: Settings["importMemory"] = {};
    for (const r of rows) {
      if (!isValidISODate(r.date) || !Number.isInteger(r.amount) || r.amount === 0) throw new ValidationError(`${r.date} の明細の金額・日付が正しくありません`);
      if ((await d.transactions.where("importKey").equals(r.key).count()) > 0) {
        result.skipped++;
        continue;
      }
      // 分類を手で直した明細は、次回から同じ摘要に同じ分類を使う
      if (r.learn) memory[r.learn.memoryKey] = { type: r.type, category: r.type === "expense" ? r.category : null, incomeSource: r.type === "income" ? r.incomeSource : null };
      const amount = Math.abs(r.amount);
      const memo = r.description.slice(0, 200);
      if (r.action.kind === "confirm") {
        const p = await d.transactions.get(r.action.plannedId);
        if (p && p.deletedAt === null && p.status === "planned") {
          await d.transactions.put({
            ...p,
            status: "confirmed",
            amount,
            date: r.date,
            accountId,
            memo: memo && memo !== p.memo ? `${p.memo}／${memo}` : p.memo,
            importKey: r.key,
            plannedAmount: p.plannedAmount ?? p.amount,
            plannedDate: p.plannedDate ?? p.date,
            autoConfirmed: false,
            updatedAt: now,
          });
          result.confirmed++;
          continue;
        }
      }
      if (r.action.kind === "link") {
        const t = await d.transactions.get(r.action.txId);
        if (t && t.deletedAt === null && !t.importKey) {
          await d.transactions.put({ ...t, importKey: r.key, updatedAt: now });
          result.linked++;
          continue;
        }
      }
      let tx: Transaction;
      if (r.type === "transfer" && opts.cashAccountId && opts.cashAccountId !== accountId) {
        tx = makeTransaction({ type: "transfer", date: r.date, amount, accountId, toAccountId: opts.cashAccountId, memo, importKey: r.key }, now);
      } else if (r.amount > 0) {
        const src = r.incomeSource ?? "other";
        tx = makeTransaction(
          { type: "income", date: r.date, amount, accountId, incomeSource: src, incomeKind: DEFAULT_KIND_BY_SOURCE[src], memo, importKey: r.key },
          now,
        );
      } else {
        tx = makeTransaction({ type: "expense", date: r.date, amount, accountId, category: r.category ?? "other", memo, importKey: r.key }, now);
      }
      await d.transactions.add(tx);
      result.added++;
    }
    if (Object.keys(memory).length) {
      const cur = (await d.settings.get("settings"))!;
      await d.settings.put({ ...cur, importMemory: { ...(cur.importMemory ?? {}), ...memory }, updatedAt: now });
    }
  });
  await syncSchedule(opts.today, d);
  return result;
}
