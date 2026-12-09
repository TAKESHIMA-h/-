import { describe, expect, it } from "vitest";
import { budgetStatus, earningsNeeded } from "@/lib/calc/budget";
import { goalProgress, planAverage, planTargets } from "@/lib/calc/goals";
import { savingsPace, projectGoalEnd, currentMonthExpected, projectAtDeparture } from "@/lib/calc/projection";
import { accounts, expense, income, settingsFor } from "./helpers";
import type { Transaction } from "@/lib/types";

const fixed = (date: string, amount: number, category: Transaction["category"], status: "planned" | "confirmed", accountId: string) =>
  expense(date, amount, accountId, { category, status, fixedCostId: `fc-${category}`, period: date.slice(0, 7) });

describe("budget", () => {
  const s = settingsFor();
  const { cash, main } = accounts();

  it("reserves unpaid fixed costs before computing free money and the daily allowance", () => {
    const txs = [
      income("2027-01-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
      fixed("2027-01-27", 26000, "rent", "planned", main.id),
      fixed("2027-01-25", 3600, "electricity", "planned", main.id),
      fixed("2027-01-25", 1700, "water", "planned", main.id),
      fixed("2027-01-25", 3200, "gas", "planned", main.id),
      expense("2027-01-05", 4000, cash.id, { category: "food" }),
      expense("2027-01-08", 3000, cash.id, { category: "social" }),
    ];
    const b = budgetStatus(s, txs, "2027-01-10");
    expect(b.livingSpent).toBe(7000);
    expect(b.unpaidFixed).toBe(34500);
    expect(b.remainingLiving).toBe(79000);
    expect(b.freeToSpend).toBe(79000 - 34500);
    expect(b.daysLeft).toBe(22);
    expect(b.dailyAllowance).toBe(Math.floor(44500 / 22));
    // 食費・交際費は日次予算で管理するので、カテゴリー別の予算行には出さない
    expect(b.categories.find((c) => c.category === "food")).toBeUndefined();
    expect(b.plannedTotal).toBe(34500 + 30000 + 35000);
    const rent = b.categories.find((c) => c.category === "rent")!;
    expect(rent.planned).toBe(26000);
    expect(rent.remaining).toBe(0);
  });

  it("keeps today's allowance stable while spending during the day", () => {
    const base = [fixed("2027-01-27", 26000, "rent", "planned", main.id)];
    const before = budgetStatus(s, base, "2027-01-10");
    const after = budgetStatus(s, [...base, expense("2027-01-10", 1500, cash.id)], "2027-01-10");
    expect(after.dailyAllowance).toBe(before.dailyAllowance);
    expect(after.todayRemaining).toBe(before.dailyAllowance - 1500);
  });

  it("confirming a fixed cost does not change free money (no double counting)", () => {
    const planned = budgetStatus(s, [fixed("2027-01-27", 26000, "rent", "planned", main.id)], "2027-01-10");
    const paid = budgetStatus(s, [fixed("2027-01-09", 26000, "rent", "confirmed", main.id)], "2027-01-10");
    expect(paid.freeToSpend).toBe(planned.freeToSpend);
    expect(paid.livingSpent + paid.unpaidFixed).toBe(26000);
  });

  it("reports overspending and an increased spending forecast", () => {
    const txs = [expense("2027-01-15", 90000, cash.id, { category: "other" })];
    const b = budgetStatus(s, txs, "2027-01-20");
    expect(b.overBudget).toBe(4000);
    expect(b.dailyAllowance).toBe(0);
    const e = earningsNeeded(s, b, 83333);
    expect(e.spendingForecast).toBe(90000);
    // 仕送り未受取 86,000 を見込んで、残り = 83,333 + 90,000 - 0 - 86,000
    expect(e.remaining).toBe(87333);
  });

  it("calculates how much more to earn this month", () => {
    const txs = [
      income("2027-01-01", 86000, main.id, { incomeSource: "allowance", incomeKind: "allowance" }),
      income("2027-01-10", 50000, cash.id),
      fixed("2027-01-27", 26000, "rent", "planned", main.id),
    ];
    const b = budgetStatus(s, txs, "2027-01-12");
    const e = earningsNeeded(s, b, 83333);
    // 必要収入 = 83,333 + 86,000（予算内で過ごす前提） = 169,333、受取済み 136,000
    expect(e.remaining).toBe(33333);
    expect(e.allowancePending).toBe(0);
  });

  it("projects month-end spending only after the first week", () => {
    expect(budgetStatus(s, [expense("2027-01-02", 5000, cash.id)], "2027-01-05").projectedLivingSpend).toBeNull();
    const b = budgetStatus(s, [expense("2027-01-02", 14000, cash.id)], "2027-01-07");
    expect(b.projectedLivingSpend).toBe(Math.round((14000 / 7) * 31));
  });
});

describe("goals: monthly targets and automatic recalculation", () => {
  const s = settingsFor();
  const { cash } = accounts();

  it("splits 1,000,000 yen over 12 months (about 83,333 yen)", () => {
    expect(planAverage(s)).toBe(83333);
    expect(Object.keys(planTargets(s))).toHaveLength(12);
  });

  it("is in 'before' state until the period starts", () => {
    const g = goalProgress(s, [], "2026-12-15");
    expect(g.status).toBe("before");
    expect(g.currentTarget).toBe(83333);
    expect(g.achievedToDate).toBe(0);
  });

  it("recalculates the remaining months after a shortfall", () => {
    // 1月は 50,000 円しか貯金できなかった
    const txs = [income("2027-01-10", 50000, cash.id)];
    const g = goalProgress(s, txs, "2027-02-03");
    expect(g.achievedCompleted).toBe(50000);
    expect(g.remainingMonthsInclCurrent).toBe(11);
    expect(g.currentTarget).toBe(Math.round(950000 / 11)); // 86,364
    expect(g.required["2027-12"]).toBe(86364);
    expect(g.diffVsPlanCompleted).toBe(50000 - 83333);
  });

  it("lowers the requirement after a surplus and keeps fixed months fixed", () => {
    const so = settingsFor({ monthlyTargetOverrides: { "2027-08": 30000 } });
    const txs = [income("2027-01-10", 150000, cash.id)];
    const g = goalProgress(so, txs, "2027-02-01");
    expect(g.required["2027-08"]).toBe(30000);
    expect(g.currentTarget).toBe(Math.round((1000000 - 150000 - 30000) / 10));
    // 当初計画: (1,000,000 - 30,000) / 11
    expect(g.plan["2027-01"]).toBe(Math.round(970000 / 11));
  });

  it("does not move this month's target while the month is in progress", () => {
    const t1 = goalProgress(s, [income("2027-01-10", 50000, cash.id)], "2027-02-03").currentTarget;
    const t2 = goalProgress(s, [income("2027-01-10", 50000, cash.id), income("2027-02-05", 99999, cash.id)], "2027-02-20").currentTarget;
    expect(t2).toBe(t1);
  });

  it("gives the average required after the current month", () => {
    const txs = [income("2027-11-10", 900000, cash.id), income("2027-12-01", 40000, cash.id)];
    const g = goalProgress(s, txs, "2027-12-05");
    expect(g.achievedToDate).toBe(940000);
    expect(g.avgRequiredAfterCurrent).toBeNull();
    expect(g.currentTarget).toBe(100000);
  });

  it("ends after the period", () => {
    const g = goalProgress(s, [income("2027-06-01", 1200000, cash.id)], "2028-01-10");
    expect(g.status).toBe("ended");
    expect(g.rate).toBeCloseTo(1.2);
  });
});

describe("projection", () => {
  const { cash, main, list } = accounts("2026-12-01");
  const s = settingsFor({ setupDate: "2026-12-01" });

  it("uses plan values until a full month has been recorded", () => {
    const p = savingsPace(s, [], "2026-12-20", 83333);
    expect(p.basis).toBe("plan");
    expect(p.monthly).toBe(83333);
  });

  it("averages the last three full months", () => {
    const txs = [
      income("2027-01-10", 80000, cash.id),
      income("2027-02-10", 90000, cash.id),
      income("2027-03-10", 100000, cash.id),
      income("2027-04-10", 10000, cash.id),
    ];
    const p = savingsPace(s, txs, "2027-05-02", 83333);
    expect(p.basis).toBe("actual");
    expect(p.monthsUsed).toEqual(["2027-02", "2027-03", "2027-04"]);
    expect(p.monthly).toBe(Math.round(200000 / 3));
  });

  it("excludes a partial setup month from the pace", () => {
    const s2 = settingsFor({ setupDate: "2026-12-09" });
    const p = savingsPace(s2, [income("2026-12-20", 999999, cash.id)], "2027-01-15", 83333);
    expect(p.basis).toBe("plan");
  });

  it("projects the year-end additional savings", () => {
    const txs = [income("2027-01-10", 90000, cash.id), income("2027-02-10", 90000, cash.id), income("2027-03-10", 90000, cash.id)];
    const today = "2027-04-05";
    const g = goalProgress(s, txs, today);
    const pace = savingsPace(s, txs, today, g.avgRequiredInclCurrent);
    const exp = currentMonthExpected(s, txs, today, pace.monthly);
    expect(projectGoalEnd(g, pace, exp)).toBe(270000 + 90000 * 9);
  });

  it("projects savings at departure from the start-of-month assets", () => {
    const txs = [income("2026-12-05", 20000, main.id)];
    const today = "2026-12-09";
    const g = goalProgress(s, txs, today);
    const pace = { monthly: 80000, basis: "actual" as const, monthsUsed: [] };
    const p = projectAtDeparture(s, list, txs, today, pace, g);
    expect(p.baseAssets).toBe(360000);
    expect(p.monthsAfterCurrent).toBe(15);
    expect(p.currentExpected).toBe(80000);
    expect(p.byPace).toBe(360000 + 80000 + 80000 * 15);
    // 計画: 12月と2028年1〜3月は期間外の平均83,333、2027年は83,333
    expect(p.byPlan).toBe(360000 + 83333 * 16);
  });
});
