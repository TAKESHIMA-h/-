/**
 * データ操作（リポジトリ層）。画面からは必ずここを通して保存する。
 * - 書き込み時に updatedAt を更新し、削除は論理削除にする（将来の差分同期のため）。
 * - 金額・日付・口座の妥当性をここで検証する。
 */
import type {
  Account,
  AccountKind,
  DailyBudgetConfig,
  DailyBudgetKey,
  ExpenseCategory,
  FixedCost,
  Fund,
  IncomeSource,
  ISODate,
  Settings,
  Transaction,
} from "../types";
import { DAILY_BUDGET_KEYS } from "../types";
import { getDB, type AppDB } from "./db";
import {
  cloneDailyBudgets,
  createDefaultSettings,
  makeAccount,
  makeDefaultFunds,
  makeTransaction,
  newId,
  nowTs,
} from "../defaults";
import { addDays, dateInMonth, dayOf, isValidISODate, monthOf } from "../calc/dates";
import {
  buildPlannedTx,
  missingPlannedTx,
  plannedId,
  plannedUpdatesForFixedCost,
} from "../calc/fixedCosts";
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
  await updateSettings(
    {
      livingBudget: input.livingBudget,
      monthlyAllowance: input.monthlyAllowance,
      excludedFromLivingBudget: [...input.excludedFromLivingBudget],
      ...dailyBudgetFields(input.dailyBudgets, input.categoryBudgets),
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
  }[];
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
    goal: { amount: input.goalAmount, startMonth: input.goalStartMonth, endMonth: input.goalEndMonth },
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
      uber_eats: main?.id,
      other_job: main?.id,
      allowance: main?.id,
      other: main?.id,
    },
  };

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
      } satisfies FixedCost,
    }));
  const fixedCosts = fixedPairs.map((p) => p.fc);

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

  // 今月の未払い固定費（予定支出）も同じトランザクションで登録する。
  // 別に登録すると、設定だけ保存された一瞬に未払い固定費なしの金額が表示されてしまう。
  const planned = missingPlannedTx(fixedCosts, new Set(txs.map((t) => t.id)), month, month, now);

  await d.transaction("rw", [d.settings, d.accounts, d.fixedCosts, d.funds, d.transactions], async () => {
    await d.settings.put(settings);
    await d.accounts.bulkPut(accounts);
    await d.fixedCosts.bulkPut(fixedCosts);
    await d.funds.bulkPut(makeDefaultFunds(input.postReturnFund, now));
    await d.transactions.bulkPut([...txs, ...planned]);
  });
}

// ---------------------------------------------------------------- 固定費の予定支出

/** 今月までの予定支出を自動登録する（何度呼んでも重複しない） */
export async function ensurePlannedFixedCosts(today: ISODate, d: AppDB = db()): Promise<number> {
  const settings = await d.settings.get("settings");
  if (!settings?.setupCompleted || !settings.setupDate) return 0;
  return d.transaction("rw", [d.fixedCosts, d.transactions], async () => {
    const fixedCosts = await d.fixedCosts.toArray();
    const ids = new Set((await d.transactions.where("fixedCostId").anyOf(fixedCosts.map((f) => f.id)).primaryKeys()) as string[]);
    const missing = missingPlannedTx(fixedCosts, ids, monthOf(settings.setupDate!), monthOf(today), nowTs());
    if (missing.length) await d.transactions.bulkAdd(missing);
    return missing.length;
  });
}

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
 * 予定支出（固定費）を、入力した内容で確定する。新しいレコードは作らない（二重計上防止）。
 */
export async function confirmPlanned(
  id: string,
  patch: Partial<TransactionInput> = {},
  d: AppDB = db(),
): Promise<Transaction> {
  const cur = await d.transactions.get(id);
  if (!cur || cur.deletedAt) throw new ValidationError("予定支出が見つかりません");
  const merged = normalize({ ...cur, ...patch, type: "expense" } as TransactionInput);
  await validateTx(merged, d);
  const next: Transaction = {
    ...cur,
    ...merged,
    status: "confirmed",
    fixedCostId: cur.fixedCostId,
    period: cur.period,
    updatedAt: nowTs(),
  } as Transaction;
  await d.transactions.put(next);
  return next;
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

/** 確定済みの固定費の支払いを「未払いの予定」に戻す（金額は固定費の設定額） */
export async function revertToPlanned(id: string, d: AppDB = db()) {
  const cur = await d.transactions.get(id);
  if (!cur?.fixedCostId || !cur.period) throw new ValidationError("固定費の記録ではありません");
  const fc = await d.fixedCosts.get(cur.fixedCostId);
  const amount = fc && !fc.deletedAt ? fc.amount : cur.amount;
  const date = fc ? dateInMonth(cur.period, fc.dayOfMonth) : cur.date;
  await d.transactions.put({ ...cur, status: "planned", amount, date, deletedAt: null, updatedAt: nowTs() });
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

// ---------------------------------------------------------------- 固定費

export type FixedCostInput = Pick<FixedCost, "name" | "category" | "amount" | "dayOfMonth" | "accountId" | "startMonth" | "endMonth" | "active">;

function validateFixed(p: FixedCostInput) {
  if (!p.name.trim()) throw new ValidationError("名前を入力してください");
  assertAmount(p.amount, "金額");
  if (!Number.isInteger(p.dayOfMonth) || p.dayOfMonth < 1 || p.dayOfMonth > 31) throw new ValidationError("支払日は1〜31で入力してください");
  if (p.endMonth && p.endMonth < p.startMonth) throw new ValidationError("終了月は開始月以降にしてください");
}

export async function addFixedCost(p: FixedCostInput, today: ISODate, d: AppDB = db()) {
  validateFixed(p);
  const now = nowTs();
  const fc: FixedCost = { ...p, name: p.name.trim(), id: newId(), createdAt: now, updatedAt: now, deletedAt: null };
  await d.fixedCosts.add(fc);
  await ensurePlannedFixedCosts(today, d);
  return fc;
}

export async function updateFixedCost(id: string, p: FixedCostInput, today: ISODate, d: AppDB = db()) {
  validateFixed(p);
  const cur = await d.fixedCosts.get(id);
  if (!cur) throw new ValidationError("固定費が見つかりません");
  const now = nowTs();
  const next: FixedCost = { ...cur, ...p, name: p.name.trim(), updatedAt: now };
  await d.transaction("rw", [d.fixedCosts, d.transactions], async () => {
    await d.fixedCosts.put(next);
    const txs = await d.transactions.where("fixedCostId").equals(id).toArray();
    const updates = plannedUpdatesForFixedCost(next, txs, monthOf(today), now);
    if (updates.length) await d.transactions.bulkPut(updates);
  });
  await ensurePlannedFixedCosts(today, d);
}

/** 固定費を削除。今月以降の未確定の予定支出も取り消す（確定済みの支払いは残す） */
export async function deleteFixedCost(id: string, today: ISODate, d: AppDB = db()) {
  const now = nowTs();
  await d.transaction("rw", [d.fixedCosts, d.transactions], async () => {
    await d.fixedCosts.update(id, { deletedAt: now, updatedAt: now });
    const txs = await d.transactions.where("fixedCostId").equals(id).toArray();
    const month = monthOf(today);
    const toCancel = txs.filter((t) => t.status === "planned" && t.deletedAt === null && (t.period ?? "") >= month);
    if (toCancel.length) await d.transactions.bulkPut(toCancel.map((t) => ({ ...t, deletedAt: now, updatedAt: now })));
  });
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
