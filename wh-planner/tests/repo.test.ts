import { beforeEach, describe, expect, it } from "vitest";
import { loadAppData } from "@/lib/db/load";
import { AppDB, setDB } from "@/lib/db/db";
import {
  addFixedCost,
  addSubscription,
  addTransaction,
  cancelSubscription,
  mergeIntoPlanned,
  adjustAccountBalance,
  completeSetup,
  confirmPlanned,
  deleteFixedCost,
  deleteTransaction,
  ensurePlannedFixedCosts,
  revertToPlanned,
  setFundAllocation,
  updateFixedCost,
  updateTransaction,
  ValidationError,
  type SetupInput,
} from "@/lib/db/repo";
import { exportBackup, parseBackup, restoreBackup, transactionsToCsv } from "@/lib/db/backup";
import { collectChanges, mergeLww } from "@/lib/db/sync";
import { assetSummary, summarizeMonth } from "@/lib/calc/ledger";
import { budgetStatus } from "@/lib/calc/budget";
import { findMatchingPlanned } from "@/lib/calc/fixedCosts";
import { DEFAULT_CATEGORY_BUDGETS } from "@/lib/constants";
import { computeSnapshot } from "@/lib/calc/snapshot";
import { buildAdvice } from "@/lib/calc/advice";
import { monthlyReport } from "@/lib/calc/report";

let db: AppDB;
let n = 0;

function setupInput(today: string, patch: Partial<SetupInput> = {}): SetupInput {
  return {
    today,
    departureDate: "2028-04-01",
    goalAmount: 1000000,
    goalStartMonth: "2027-01",
    goalEndMonth: "2027-12",
    postReturnFund: 1000000,
    preDepartureTotalGoal: null,
    monthlyAllowance: 86000,
    livingBudget: 86000,
    categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS },
    incomeThreshold: 1360000,
    accounts: [
      { name: "現金", kind: "cash", balance: 12000, isSavings: false },
      { name: "メイン銀行口座", kind: "bank_main", balance: 40000, isSavings: false },
      { name: "貯金用口座", kind: "bank_savings", balance: 300000, isSavings: true },
    ],
    fixedCosts: [
      { name: "家賃", category: "rent", amount: 26000, dayOfMonth: 27, paidThisMonth: false },
      { name: "電気代", category: "electricity", amount: 3600, dayOfMonth: 25, paidThisMonth: false },
    ],
    thisMonth: { allowanceReceived: 0, workIncome: 0, workSource: "fishing_port", livingSpent: 0 },
    ...patch,
  };
}

async function all() {
  const d = await loadAppData(db);
  return { ...d, settings: d.settings! };
}

beforeEach(async () => {
  db = new AppDB(`test-${++n}`);
  setDB(db);
});

describe("initial setup", () => {
  it("stores the user's entered balances and creates planned fixed costs for this month", async () => {
    await completeSetup(setupInput("2026-12-09"));
    const d = await all();
    expect(d.settings.setupCompleted).toBe(true);
    expect(d.settings.setupDate).toBe("2026-12-09");
    expect(d.accounts).toHaveLength(3);
    expect(assetSummary(d.accounts, d.transactions, "2026-12-09")).toMatchObject({ total: 352000, savings: 300000 });
    const planned = d.transactions.filter((t) => t.status === "planned");
    expect(planned.filter((t) => t.period === "2026-12").map((t) => t.category).sort()).toEqual(["electricity", "rent"]);
    // 渡航月（2028年4月）までの予定も作る。仕送りは入金日（1日）が過ぎているので来月から
    expect(new Set(planned.map((t) => t.period)).size).toBe(17);
    const allowance = planned.filter((t) => t.incomeSource === "allowance");
    expect(allowance[0]).toMatchObject({ type: "income", date: "2027-01-01", amount: 86000 });
    expect(allowance).toHaveLength(16);
    expect(d.calendarRules.map((r) => r.name)).toContain("漁港");
    expect(d.funds).toHaveLength(5);
    // 架空の収入や支出は登録しない
    expect(d.transactions.filter((t) => t.status === "confirmed")).toHaveLength(0);
  });

  it("records pre-tracking data for the setup month without changing balances", async () => {
    await completeSetup(
      setupInput("2026-12-09", {
        thisMonth: { allowanceReceived: 86000, workIncome: 30000, workSource: "fishing_port", livingSpent: 12000 },
        fixedCosts: [{ name: "家賃", category: "rent", amount: 26000, dayOfMonth: 5, paidThisMonth: true }],
      }),
    );
    const d = await all();
    // 残高は入力したまま
    expect(assetSummary(d.accounts, d.transactions, "2026-12-09").total).toBe(352000);
    const sum = summarizeMonth(d.transactions, "2026-12", d.settings);
    expect(sum.income).toBe(116000);
    expect(sum.expense).toBe(26000 + 12000);
    // 家賃は支払済みとして記録され、予定支出は重複して作られない
    expect(d.transactions.filter((t) => t.category === "rent" && t.period === "2026-12")).toHaveLength(1);
    expect(sum.plannedUnpaid).toBe(0);
    // 今月の仕送りを受け取り済みなので、仕送りの予定は来月から
    expect(d.transactions.filter((t) => t.incomeSource === "allowance" && t.status === "planned")[0].date).toBe("2027-01-01");
  });
});

describe("fixed costs: planned expenses without double counting", () => {
  beforeEach(async () => {
    await completeSetup(setupInput("2026-12-09"));
  });

  it("is idempotent and generates the next month after the month changes", async () => {
    expect(await ensurePlannedFixedCosts("2026-12-20")).toBe(0);
    expect(await ensurePlannedFixedCosts("2026-12-20")).toBe(0);
    // 1月になると、予定日が来た家賃（12月27日）と仕送り（1月1日）が自動で確定する
    expect(await ensurePlannedFixedCosts("2027-01-01")).toBe(2);
    expect(await ensurePlannedFixedCosts("2027-01-02")).toBe(0);
    // 数か月アプリを開かなくても、抜けた月の分がまとめて作られる
    expect(await ensurePlannedFixedCosts("2027-04-10")).toBeGreaterThan(0);
    const d = await all();
    const rent = d.transactions.filter((t) => t.category === "rent");
    expect(new Set(rent.map((t) => t.period)).size).toBe(rent.length);
    // 家賃（金額が決まっている）は予定日に自動で確定。電気代（毎月変わる）は確認待ちのまま
    expect(rent.filter((t) => t.status === "confirmed").map((t) => t.period)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
    expect(rent.find((t) => t.period === "2027-01")).toMatchObject({ autoConfirmed: true, plannedAmount: 26000 });
    const elec = d.transactions.filter((t) => t.category === "electricity" && t.status === "confirmed");
    expect(elec).toHaveLength(0);
    expect(summarizeMonth(d.transactions, "2027-02", d.settings)).toMatchObject({ income: 86000, expense: 26000 });
  });

  it("confirming a planned cost with a different amount updates the same record", async () => {
    const d0 = await all();
    const elec = d0.transactions.find((t) => t.category === "electricity")!;
    await confirmPlanned(elec.id, { amount: 4120, date: "2026-12-24" });
    const d = await all();
    const elecs = d.transactions.filter((t) => t.category === "electricity" && t.period === "2026-12");
    expect(elecs).toHaveLength(1);
    expect(elecs[0]).toMatchObject({ status: "confirmed", amount: 4120, period: "2026-12", plannedAmount: 3600 });
    const sum = summarizeMonth(d.transactions, "2026-12", d.settings);
    expect(sum.expense).toBe(4120);
    expect(sum.plannedUnpaid).toBe(26000);
    // 残高にも1回だけ反映
    expect(assetSummary(d.accounts, d.transactions, "2026-12-31").total).toBe(352000 - 4120);
  });

  it("finds the matching planned cost when the user enters the payment manually", async () => {
    const d = await all();
    const m = findMatchingPlanned(d.transactions, "rent", "2026-12-26");
    expect(m?.period).toBe("2026-12");
    expect(findMatchingPlanned(d.transactions, "food", "2026-12-26")).toBeNull();
    expect(findMatchingPlanned(d.transactions, "rent", "2027-01-26")?.period).toBe("2027-01");
  });

  it("does not regenerate a skipped month and can revert a payment to planned", async () => {
    const d0 = await all();
    const rent = d0.transactions.find((t) => t.category === "rent")!;
    await deleteTransaction(rent.id);
    expect(await ensurePlannedFixedCosts("2026-12-30")).toBe(0);
    let d = await all();
    expect(d.transactions.filter((t) => t.category === "rent" && t.period === "2026-12" && t.deletedAt === null)).toHaveLength(0);

    const elec = d.transactions.find((t) => t.category === "electricity")!;
    await confirmPlanned(elec.id, { amount: 5000 });
    await revertToPlanned(elec.id);
    d = await all();
    expect(d.transactions.find((t) => t.id === elec.id)).toMatchObject({ status: "planned", amount: 3600 });
    // 自動確定の対象でも、戻した予定は勝手に確定しない
    const rentJan = d.transactions.find((t) => t.category === "rent" && t.period === "2027-01")!;
    await confirmPlanned(rentJan.id);
    await revertToPlanned(rentJan.id);
    await ensurePlannedFixedCosts("2027-01-30");
    d = await all();
    expect(d.transactions.find((t) => t.id === rentJan.id)?.status).toBe("planned");
  });

  it("propagates template changes to unpaid planned costs only", async () => {
    const d0 = await all();
    const fc = d0.fixedCosts.find((f) => f.category === "rent")!;
    const elecTx = d0.transactions.find((t) => t.category === "electricity")!;
    await confirmPlanned(elecTx.id);
    await updateFixedCost(fc.id, { ...fc, amount: 27000, dayOfMonth: 31 }, "2026-12-10");
    const d = await all();
    const rentTx = d.transactions.find((t) => t.fixedCostId === fc.id && t.period === "2026-12")!;
    expect(rentTx).toMatchObject({ amount: 27000, date: "2026-12-31", status: "planned" });
  });

  it("deleting a fixed cost cancels future unpaid planned costs but keeps payments", async () => {
    const d0 = await all();
    const fc = d0.fixedCosts.find((f) => f.category === "electricity")!;
    const tx = d0.transactions.find((t) => t.fixedCostId === fc.id)!;
    await confirmPlanned(tx.id);
    const rentFc = d0.fixedCosts.find((f) => f.category === "rent")!;
    await deleteFixedCost(rentFc.id, "2026-12-10");
    await deleteFixedCost(fc.id, "2026-12-10");
    await ensurePlannedFixedCosts("2027-02-01");
    const d = await all();
    const alive = d.transactions.filter((t) => t.deletedAt === null && t.type === "expense");
    expect(alive).toHaveLength(1);
    expect(alive[0].status).toBe("confirmed");
  });

  it("adding a fixed cost mid-month registers it for this month", async () => {
    const d0 = await all();
    await addFixedCost(
      { name: "スマホ", category: "telecom", amount: 2000, dayOfMonth: 15, accountId: d0.accounts[1].id, startMonth: "2026-12", endMonth: null, active: true },
      "2026-12-10",
    );
    const d = await all();
    const b = budgetStatus(d.settings, d.transactions, "2026-12-10");
    expect(b.unpaidFixed).toBe(26000 + 3600 + 2000);
  });
});

describe("subscriptions and reconciliation", () => {
  beforeEach(async () => {
    await completeSetup(setupInput("2026-12-09"));
  });

  it("adds planned charges on renewal dates and stops them when cancelled, keeping past payments", async () => {
    const d0 = await all();
    const sub = await addSubscription(
      {
        name: "音楽",
        price: 980,
        billing: "monthly",
        startDate: "2026-10-20",
        nextRenewalDate: "2026-12-20",
        accountId: d0.accounts[1].id,
        category: "subscription",
        autoRenew: true,
        budgetMode: "social",
        autoConfirm: true,
        memo: "",
      },
      "2026-12-09",
    );
    let d = await all();
    const charges = () => d.transactions.filter((t) => t.subscriptionId === sub.id && t.deletedAt === null);
    expect(charges()[0]).toMatchObject({ date: "2026-12-20", amount: 980, status: "planned", dailyBudgetKey: "social" });
    await ensurePlannedFixedCosts("2027-01-21");
    d = await all();
    expect(charges().filter((t) => t.status === "confirmed").map((t) => t.date)).toEqual(["2026-12-20", "2027-01-20"]);
    await cancelSubscription(sub.id, "2027-02-01", "2027-01-21");
    d = await all();
    expect(charges().map((t) => t.date)).toEqual(["2026-12-20", "2027-01-20"]);
  });

  it("merges a manually entered payment into the planned record so it is counted once", async () => {
    const d0 = await all();
    const elec = d0.transactions.find((t) => t.category === "electricity" && t.period === "2026-12")!;
    const actual = await addTransaction({ type: "expense", date: "2026-12-26", amount: 4321, accountId: d0.accounts[1].id, category: "electricity", memo: "12月分" });
    await mergeIntoPlanned(elec.id, actual.id);
    const d = await all();
    const sum = summarizeMonth(d.transactions, "2026-12", d.settings);
    expect(sum.expense).toBe(4321);
    expect(d.transactions.find((t) => t.id === elec.id)).toMatchObject({ status: "confirmed", amount: 4321, plannedAmount: 3600, date: "2026-12-26" });
    expect(d.transactions.find((t) => t.id === actual.id)).toMatchObject({ mergedInto: elec.id });
    expect(d.transactions.find((t) => t.id === actual.id)?.deletedAt).not.toBeNull();
  });
});

describe("transactions", () => {
  beforeEach(async () => {
    await completeSetup(setupInput("2026-12-09"));
  });

  it("validates input", async () => {
    const d = await all();
    const [cash] = d.accounts;
    await expect(addTransaction({ type: "expense", date: "2026-12-10", amount: 0, accountId: cash.id, category: "food" })).rejects.toBeInstanceOf(ValidationError);
    await expect(addTransaction({ type: "expense", date: "2026-02-30", amount: 100, accountId: cash.id, category: "food" })).rejects.toThrow("日付");
    await expect(addTransaction({ type: "transfer", date: "2026-12-10", amount: 100, accountId: cash.id, toAccountId: cash.id })).rejects.toThrow("同じ");
    await expect(addTransaction({ type: "expense", date: "2026-12-10", amount: 1.5, accountId: cash.id, category: "food" })).rejects.toThrow();
  });

  it("edits and soft-deletes transactions and keeps fields consistent with the type", async () => {
    const d0 = await all();
    const [cash, main] = d0.accounts;
    const tx = await addTransaction({ type: "income", date: "2026-12-10", amount: 8000, accountId: cash.id, incomeSource: "fishing_port", hours: 6 });
    expect(tx.incomeKind).toBe("salary");
    await updateTransaction(tx.id, { amount: 9000, accountId: main.id });
    let d = await all();
    expect(d.transactions.find((t) => t.id === tx.id)).toMatchObject({ amount: 9000, accountId: main.id, hours: 6 });
    // 種類を支出に変えたら収入用の項目は消える
    await updateTransaction(tx.id, { type: "expense", category: "food" });
    d = await all();
    expect(d.transactions.find((t) => t.id === tx.id)).toMatchObject({ incomeSource: null, hours: null, category: "food" });
    await deleteTransaction(tx.id);
    d = await all();
    expect(d.transactions.find((t) => t.id === tx.id)?.deletedAt).not.toBeNull();
  });

  it("adjusts a balance without affecting income or expense", async () => {
    const d0 = await all();
    const cash = d0.accounts[0];
    await adjustAccountBalance(cash.id, 11000, "2026-12-10");
    const d = await all();
    expect(assetSummary(d.accounts, d.transactions, "2026-12-10").byAccount[cash.id]).toBe(11000);
    const sum = summarizeMonth(d.transactions, "2026-12", d.settings);
    expect(sum.expense).toBe(0);
  });
});

describe("funds", () => {
  it("does not allow allocating the same money twice", async () => {
    await completeSetup(setupInput("2026-12-09"));
    const d = await all();
    const [a, b] = d.funds;
    await setFundAllocation(a.id, 200000, "2026-12-09");
    await expect(setFundAllocation(b.id, 150000, "2026-12-09")).rejects.toThrow("最大 100,000 円");
    await setFundAllocation(b.id, 100000, "2026-12-09");
    // 自分自身の割当は上限計算から除く（変更できる）
    await setFundAllocation(a.id, 150000, "2026-12-09");
  });
});

describe("backup", () => {
  it("round-trips all data through JSON and rejects foreign files", async () => {
    await completeSetup(setupInput("2026-12-09"));
    const d0 = await all();
    await addTransaction({ type: "expense", date: "2026-12-10", amount: 1234, accountId: d0.accounts[0].id, category: "food", memo: '=SUM(A1),"x"' });
    const file = await exportBackup();
    const text = JSON.stringify(file);

    const other = new AppDB(`restore-${n}`);
    await restoreBackup(parseBackup(text), other);
    expect(await other.transactions.count()).toBe(await db.transactions.count());
    expect((await other.settings.get("settings"))?.setupDate).toBe("2026-12-09");

    expect(() => parseBackup("{}")).toThrow("バックアップファイルではありません");
    expect(() => parseBackup("not json")).toThrow("JSON");
    const csv = transactionsToCsv(await all());
    expect(csv.startsWith("﻿日付,種類")).toBe(true);
    expect(csv).toContain(`"'=SUM(A1),""x"""`);
  });

  it("collects changes for future sync and merges last-writer-wins", async () => {
    await completeSetup(setupInput("2026-12-09"));
    const before = new Date(Date.now() + 1000).toISOString();
    const changes = await collectChanges(before);
    expect(changes.transactions).toHaveLength(0);
    const local = [{ id: "a", updatedAt: "2027-01-02" }];
    const remote = [{ id: "a", updatedAt: "2027-01-01" }, { id: "b", updatedAt: "2027-01-01" }];
    expect(mergeLww(local, remote).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("crossing a month with unconfirmed fixed costs", () => {
  it("keeps last month's unconfirmed fixed costs visible after the month changes", async () => {
    const base = setupInput("2026-12-09");
    await completeSetup({ ...base, fixedCosts: base.fixedCosts.map((f) => ({ ...f, autoConfirm: false })) });
    await ensurePlannedFixedCosts("2027-01-05");
    let d = await all();
    const snap = computeSnapshot(d, "2027-01-05");
    // 12月の2件は前の月の未確定として残り、1月分は今月の未払いとして確保される
    expect(snap.pastUnpaid.map((t) => t.period)).toEqual(["2026-12", "2026-12"]);
    expect(snap.budget.unpaidFixed).toBe(26000 + 3600);
    const advice = buildAdvice(d, snap);
    expect(advice[0].id).toBe("past-unpaid-fixed");
    expect(advice[0].text).toBe("2026年12月の予定支出2件（29,600円）が未確定のままです。");
    // 確定した月のレポートでも未確定分を知らせる
    const report = monthlyReport(d, "2026-12", "2027-01-05")!;
    expect(report.lines.find((l) => l.key === "unpaid-past")?.text).toBe(
      "12月の予定支出のうち2件（29,600円）が未確定のため、この金額には含まれていません。支払済みなら確定してください。",
    );

    // 後から先月分を確定すると、先月の支出に入り、一覧から消える（二重計上しない）
    const rent = snap.pastUnpaid.find((t) => t.category === "rent")!;
    await confirmPlanned(rent.id, { amount: 26000 });
    d = await all();
    const after = computeSnapshot(d, "2027-01-05");
    expect(after.pastUnpaid).toHaveLength(1);
    expect(summarizeMonth(d.transactions, "2026-12", d.settings).expense).toBe(26000);
    expect(summarizeMonth(d.transactions, "2027-01", d.settings).expense).toBe(0);
    // 12月分（確定）と1月分（未払い）。2月以降の予定もある
    expect(d.transactions.filter((t) => t.category === "rent" && t.deletedAt === null && t.date < "2027-02-01")).toHaveLength(2);
  });
});
