import { describe, expect, it } from "vitest";
import { annualIncome, thresholdStatus } from "@/lib/calc/annual";
import { runScenario, defaultSimulation } from "@/lib/calc/simulation";
import { monthlyReport } from "@/lib/calc/report";
import { buildAdvice } from "@/lib/calc/advice";
import { computeSnapshot } from "@/lib/calc/snapshot";
import { fundStatus } from "@/lib/calc/funds";
import { accounts, appData, expense, income, settingsFor } from "./helpers";
import type { Fund } from "@/lib/types";

describe("annual income and thresholds", () => {
  const { cash, main } = accounts();
  const s = settingsFor({ setupDate: "2026-12-01" });
  const txs = [
    income("2027-01-10", 60000, cash.id, { incomeSource: "fishing_port", incomeKind: "salary" }),
    income("2027-01-20", 40000, main.id, { incomeSource: "other_job", incomeKind: "salary", withheld: 2000 }),
    income("2027-01-25", 50000, main.id, { incomeSource: "uber_eats", incomeKind: "contract" }),
    expense("2027-01-26", 8000, main.id, { category: "fuel", businessSource: "uber_eats" }),
    income("2027-01-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
    income("2026-12-20", 99999, cash.id),
  ];

  it("keeps salary, contract income and allowance separate", () => {
    const a = annualIncome(s, txs, 2027);
    expect(a.salary).toBe(102000); // 額面（源泉徴収前）
    expect(a.contractRevenue).toBe(50000);
    expect(a.contractExpenses).toBe(8000);
    expect(a.contractIncome).toBe(42000);
    expect(a.allowance).toBe(86000);
    expect(a.rows[0].salary).toBe(102000);
  });

  it("supports different calculation bases and manual adjustments", () => {
    const s2 = settingsFor({ annualIncomeAdjustments: { "2027": { salary: 10000, contractRevenue: 0, contractExpenses: 0 } } });
    const a = annualIncome(s2, txs, 2027);
    const th = (basis: "salary" | "salary_plus_contract_income" | "salary_plus_contract_revenue") =>
      thresholdStatus(s2, a, { id: "t", name: "基準", amount: 1360000, basis, note: "" }, "2027-02-15");
    expect(th("salary").current).toBe(112000);
    expect(th("salary_plus_contract_income").current).toBe(154000);
    expect(th("salary_plus_contract_revenue").current).toBe(162000);
    expect(th("salary").remaining).toBe(1360000 - 112000);
  });

  it("projects the yearly total and the month the threshold is crossed", () => {
    const many = Array.from({ length: 6 }, (_, i) => income(`2027-${String(i + 1).padStart(2, "0")}-10`, 150000, cash.id));
    const a = annualIncome(s, many, 2027);
    const t = thresholdStatus(s, a, { id: "t", name: "基準", amount: 1360000, basis: "salary", note: "" }, "2027-07-03");
    expect(t.current).toBe(900000);
    // 7月は平均150,000を見込む → 900,000 + 150,000 + 150,000 × 5
    expect(t.projected).toBe(1800000);
    expect(t.crossingMonth).toBe("2027-10");
    expect(t.monthlyRoom).toBe(Math.floor(460000 / 6));
  });
});

describe("working holiday simulation", () => {
  const p = defaultSimulation({ monthlyAllowance: 86000, livingBudget: 86000, monthlyWorkTarget: 83333 });
  const ctx = { currentSavings: 300000, today: "2027-01-01", departureDate: "2028-04-01", postReturnFund: 1000000 };

  it("computes the standard scenario step by step", () => {
    const r = runScenario(p, "standard", ctx);
    expect(r.jpMonths).toBe(15);
    expect(r.atDeparture).toBe(300000 + 83333 * 15 - 100000);
    expect(r.afterDepartureCosts).toBe(r.atDeparture - 420000);
    expect(r.workMonths).toBe(10);
    // 25 AUD × 100円 × 0.85 × 30h × 52/12
    expect(r.abroadMonthlyIncome).toBe(Math.round(25 * 100 * 0.85 * 30 * (52 / 12)));
    const expected = r.afterDepartureCosts + r.abroadMonthlyIncome * 9 - 220000 * 10 - 800000;
    expect(r.atReturn).toBe(Math.round(expected));
    expect(r.timeline[r.timeline.length - 1].month).toBe("2029-04");
  });

  it("orders scenarios and finds break-even hours", () => {
    const o = runScenario(p, "optimistic", ctx);
    const s = runScenario(p, "standard", ctx);
    const w = runScenario(p, "pessimistic", ctx);
    expect(o.atReturn).toBeGreaterThan(s.atReturn);
    expect(s.atReturn).toBeGreaterThan(w.atReturn);
    expect(w.minBalance).toBeLessThanOrEqual(w.atReturn);
    if (s.breakEvenWeeklyHours !== null) {
      const tuned = { ...p, scenarios: { ...p.scenarios, standard: { ...p.scenarios.standard, abroadWeeklyHours: s.breakEvenWeeklyHours } } };
      const r = runScenario(tuned, "standard", ctx);
      expect(Math.abs(r.surplus)).toBeLessThan(50000);
    }
  });

  it("models jobless months as zero income", () => {
    const base = runScenario(p, "standard", ctx);
    const more = runScenario({ ...p, scenarios: { ...p.scenarios, standard: { ...p.scenarios.standard, abroadJoblessMonths: 3 } } }, "standard", ctx);
    expect(base.atReturn - more.atReturn).toBe(base.abroadMonthlyIncome * 2);
  });
});

describe("monthly report and advice", () => {
  const { cash, main, list } = accounts("2027-01-01");
  const s = settingsFor({ setupDate: "2027-01-01" });
  const txs = [
    income("2027-01-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
    income("2027-01-15", 90000, cash.id, { hours: 80 }),
    expense("2027-01-27", 26000, main.id, { category: "rent", fixedCostId: "fc", period: "2027-01" }),
    expense("2027-01-10", 30000, cash.id, { category: "food" }),
    expense("2027-01-12", 5000, cash.id, { category: "social" }),
    expense("2027-01-20", 17500, cash.id, { category: "daily" }),
    income("2027-02-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
    expense("2027-02-03", 10000, cash.id, { category: "social" }),
  ];
  const data = appData({ settings: s, accounts: list, transactions: txs });

  it("writes the summary sentences from real data", () => {
    const r = monthlyReport(data, "2027-01", "2027-02-05")!;
    const text = r.lines.map((l) => l.text).join("\n");
    expect(text).toContain("1月は合計78,500円を使用しました。生活予算86,000円に対して7,500円の余裕があります。");
    expect(text).toContain("1月の貯金額は97,500円です。目標の83,333円を14,167円上回っています。");
    expect(text).toContain("現在のペースでは、2027年12月末までに117万円の追加貯金ができる見込みです。");
    expect(text).toContain("漁港 1,125円");
    expect(text).toContain("毎月平均82,045円の貯金が必要です");
  });

  it("compares with the previous month", () => {
    const r = monthlyReport(data, "2027-02", "2027-02-05")!;
    expect(r.lines.map((l) => l.text)).toContain("先月と比較して交際費が5,000円増加しています。");
    expect(monthlyReport(data, "2027-03", "2027-02-05")).toBeNull();
  });

  it("produces calm, number-based advice", () => {
    const snap = computeSnapshot(data, "2027-02-05");
    const advice = buildAdvice(data, snap);
    const texts = advice.map((a) => a.text);
    // 2月は3日に交際費10,000円 → 5日までの日次予算 floor(35,000×5/28)=6,250円 を超えている
    expect(texts).toContain("交際費・その他が今日の予算を3,750円超えています。");
    expect(texts.some((t) => t.includes("あと") && t.includes("稼ぐと"))).toBe(true);
    // 警告が先に並ぶ
    const levels = advice.map((a) => a.level);
    expect(levels).toEqual([...levels].sort((a, b) => ["warning", "info", "positive"].indexOf(a) - ["warning", "info", "positive"].indexOf(b)));
  });
});

describe("fund status", () => {
  it("reports unallocated and over-allocated money", () => {
    const f = (allocated: number, i: number): Fund => ({
      id: `f${i}`, createdAt: "", updatedAt: "", deletedAt: null, key: "custom", name: `f${i}`, target: 100000, allocated, sortOrder: i,
    });
    expect(fundStatus([f(100000, 0), f(50000, 1)], 200000)).toMatchObject({ allocatedTotal: 150000, unallocated: 50000, overAllocated: 0 });
    expect(fundStatus([f(100000, 0), f(150000, 1)], 200000).overAllocated).toBe(50000);
  });
});
