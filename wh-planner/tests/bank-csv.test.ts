import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  classify,
  decodeCsvBytes,
  findHeader,
  lastBalance,
  parseAmount,
  parseCsv,
  parseDate,
  planImport,
  readStatements,
} from "@/lib/import/bank-csv";
import { AppDB, setDB } from "@/lib/db/db";
import { loadAppData } from "@/lib/db/load";
import { addSubscription, addTransaction, completeSetup, ensurePlannedFixedCosts, importBankRows, type BankImportRow, type SetupInput } from "@/lib/db/repo";
import { summarizeMonth } from "@/lib/calc/ledger";
import { DEFAULT_CATEGORY_BUDGETS } from "@/lib/constants";

const sample = () => readFileSync(join(__dirname, "fixtures", "yucho-sample.csv"));

function read() {
  const { text, encoding } = decodeCsvBytes(sample());
  const rows = parseCsv(text);
  const h = findHeader(rows)!;
  return { encoding, rows, h, ...readStatements(rows, h.headerRow, h.map) };
}

describe("reading a bank CSV", () => {
  it("decodes Shift_JIS, finds the header after the account info and reads every row", () => {
    const r = read();
    expect(r.encoding).toBe("shift_jis");
    expect(r.h.headerRow).toBe(2);
    expect(r.h.map).toMatchObject({ date: 0, deposit: 2, withdrawal: 3, description: [4, 5], balance: 6 });
    expect(r.statements.map((s) => [s.date, s.amount])).toEqual([
      ["2026-12-01", 86000],
      ["2026-12-05", -10000],
      ["2026-12-10", -4120],
      ["2026-12-25", 52800],
      ["2026-12-27", -26000],
      ["2026-12-28", -990],
      ["2026-12-28", -990],
    ]);
    expect(r.statements[2].description).toBe("自払 デンキリヨウキン");
    expect(lastBalance(r.statements)).toEqual({ date: "2026-12-28", balance: 136700 });
  });

  it("reads UTF-8 with a BOM, quoted commas and a signed amount column", () => {
    const text = "﻿日付,摘要,金額,残高\r\n2026/12/03,\"コンビニ, 駅前\",-480,1000\n";
    const { text: t, encoding } = decodeCsvBytes(new TextEncoder().encode(text));
    expect(encoding).toBe("utf-8");
    const rows = parseCsv(t);
    const h = findHeader(rows)!;
    expect(readStatements(rows, h.headerRow, h.map).statements[0]).toMatchObject({ date: "2026-12-03", amount: -480, description: "コンビニ, 駅前", balance: 1000 });
  });

  it("parses Japanese date and amount formats", () => {
    expect(parseDate("20261201")).toBe("2026-12-01");
    expect(parseDate("2026/1/5")).toBe("2026-01-05");
    expect(parseDate("2026年12月1日")).toBe("2026-12-01");
    expect(parseDate("R08.12.01")).toBe("2026-12-01");
    expect(parseDate("令和8年12月1日")).toBe("2026-12-01");
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseAmount("１２，３４５円")).toBe(12345);
    expect(parseAmount("△500")).toBe(-500);
    expect(parseAmount("")).toBe(0);
    expect(parseAmount("abc")).toBeNull();
  });
});

describe("classifying bank statements", () => {
  it("uses keywords, then learned descriptions", () => {
    const at = (description: string, amount: number) => ({ description: description.normalize("NFKC"), amount, date: "2026-12-10" });
    expect(classify(at("ｶｰﾄﾞ", -10000), {}, [])).toMatchObject({ type: "transfer" });
    expect(classify(at("自払 ﾃﾞﾝｷﾘﾖｳｷﾝ", -4120), {}, [])).toMatchObject({ type: "expense", category: "electricity" });
    expect(classify(at("ﾗﾗｺｰﾌﾟ ｷﾕｳﾖ", 52800), {}, [])).toMatchObject({ type: "income", incomeSource: "lalacoop" });
    expect(classify(at("NETFLIX.COM", -990), {}, [])).toMatchObject({ category: "subscription" });
    expect(classify(at("ｺﾝﾋﾞﾆ", -500), {}, [])).toMatchObject({ category: "other", by: "default" });
    const memory = { "コンビニ": { type: "expense" as const, category: "food" as const, incomeSource: null } };
    expect(classify(at("ｺﾝﾋﾞﾆ", -500), memory, [])).toMatchObject({ category: "food", by: "memory" });
  });
});

describe("importing a bank CSV", () => {
  let db: AppDB;
  let n = 0;
  const setup: SetupInput = {
    today: "2026-11-20",
    departureDate: "2028-04-01",
    goalAmount: 1000000,
    goalStartMonth: "2027-01",
    goalEndMonth: "2027-12",
    postReturnFund: 1000000,
    preDepartureTotalGoal: null,
    monthlyAllowance: 86000,
    livingBudget: 99500,
    categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS },
    incomeThreshold: 1360000,
    accounts: [
      { name: "現金", kind: "cash", balance: 5000, isSavings: false },
      { name: "ゆうちょ", kind: "bank_main", balance: 40000, isSavings: false },
    ],
    fixedCosts: [
      { name: "家賃", category: "rent", amount: 26000, dayOfMonth: 27, paidThisMonth: false, autoConfirm: false },
      { name: "電気代", category: "electricity", amount: 3600, dayOfMonth: 10, paidThisMonth: false },
    ],
    thisMonth: { allowanceReceived: 0, workIncome: 0, workSource: "fishing_port", livingSpent: 0 },
  };

  beforeEach(async () => {
    db = new AppDB(`csv-${++n}`);
    setDB(db);
    await completeSetup(setup);
  });

  const all = async () => {
    const d = await loadAppData(db);
    return { ...d, settings: d.settings! };
  };

  const toRows = (plan: ReturnType<typeof planImport>): BankImportRow[] =>
    plan
      .filter((r) => r.include && r.action.kind !== "duplicate")
      .map((r) => ({
        key: r.key,
        date: r.statement.date,
        amount: r.statement.amount,
        description: r.statement.description,
        type: r.classification.type,
        category: r.classification.category,
        incomeSource: r.classification.incomeSource,
        action: r.action as BankImportRow["action"],
      }));

  it("confirms matching planned items instead of adding them twice, and skips a second import", async () => {
    let d = await all();
    const bank = d.accounts.find((a) => a.kind === "bank_main")!;
    const cash = d.accounts.find((a) => a.kind === "cash")!;
    // 仕送り（12月1日）は予定日に自動で確定済み。家賃・電気代は未確定の予定
    await ensurePlannedFixedCosts("2026-12-20");
    d = await all();
    const plan = planImport(read().statements, bank.id, d);
    expect(plan.map((r) => r.action.kind)).toEqual(["link", "new", "confirm", "new", "confirm", "new", "new"]);
    expect(plan[0].classification.incomeSource).toBe("allowance");

    const res = await importBankRows(bank.id, toRows(plan), { cashAccountId: cash.id, today: "2026-12-30" });
    expect(res).toEqual({ added: 4, confirmed: 2, linked: 1, skipped: 0 });
    d = await all();
    const dec = summarizeMonth(d.transactions, "2026-12", d.settings);
    // 家賃・電気は予定が確定（1件ずつ）。ATM 引き出しは支出ではなく現金への移動
    expect(d.transactions.filter((t) => t.category === "rent" && t.period === "2026-12" && t.deletedAt === null)).toHaveLength(1);
    expect(d.transactions.find((t) => t.category === "electricity" && t.period === "2026-12")).toMatchObject({ status: "confirmed", amount: 4120, plannedAmount: 3600 });
    expect(dec.expense).toBe(26000 + 4120 + 990 * 2);
    expect(dec.incomeBySource.lalacoop).toBe(52800);
    expect(dec.incomeBySource.allowance).toBe(86000);

    // 同じファイルをもう一度取り込んでも増えない
    const again = planImport(read().statements, bank.id, d);
    expect(again.every((r) => r.action.kind === "duplicate")).toBe(true);
  });

  it("links a manually entered payment with the same amount instead of adding it again", async () => {
    let d = await all();
    const bank = d.accounts.find((a) => a.kind === "bank_main")!;
    await addTransaction({ type: "expense", date: "2026-12-28", amount: 990, accountId: bank.id, category: "subscription", memo: "Netflix" });
    d = await all();
    const plan = planImport(read().statements, bank.id, d);
    expect(plan.slice(5).map((r) => r.action.kind)).toEqual(["link", "new"]);
  });

  it("only confirms a subscription when the amount is the same", async () => {
    let d = await all();
    const bank = d.accounts.find((a) => a.kind === "bank_main")!;
    const sub = (name: string, price: number, next: string) =>
      addSubscription(
        { name, price, billing: "monthly", startDate: "2026-11-01", nextRenewalDate: next, accountId: bank.id, category: "subscription", autoRenew: true, budgetMode: "fixed", autoConfirm: false, memo: "" },
        "2026-12-01",
      );
    // 12月28日の 990円 2件のうち、近い 1,080円の予定（12/24）には当てず、990円の予定（12/22）だけを確定する
    await sub("音楽配信", 1080, "2026-12-24");
    const video = await sub("動画配信", 990, "2026-12-22");
    d = await all();
    const plan = planImport(read().statements, bank.id, d);
    const videoPlan = d.transactions.find((t) => t.subscriptionId === video.id && t.date === "2026-12-22")!;
    expect(plan.slice(5).map((r) => r.action)).toEqual([{ kind: "confirm", plannedId: videoPlan.id }, { kind: "new" }]);
  });
});
