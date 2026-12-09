import { describe, expect, it } from "vitest";
import {
  addMonths,
  daysInMonth,
  daysLeftInMonth,
  diffDays,
  monthRange,
  monthsBetween,
  dateInMonth,
  isValidISODate,
  todayISO,
} from "@/lib/calc/dates";
import { accountBalances, assetSummary, netFlow, summarizeMonth } from "@/lib/calc/ledger";
import { makeTransaction } from "@/lib/defaults";
import { accounts, expense, income, settingsFor } from "./helpers";

describe("dates", () => {
  it("adds months across year boundaries", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2027-03", 13)).toBe("2028-04");
    expect(addMonths("2027-01", -13)).toBe("2025-12");
  });

  it("knows month lengths including leap years", () => {
    expect(daysInMonth("2027-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-12")).toBe(31);
    expect(dateInMonth("2027-02", 31)).toBe("2027-02-28");
  });

  it("counts remaining days including today", () => {
    expect(daysLeftInMonth("2027-01-31")).toBe(1);
    expect(daysLeftInMonth("2027-01-01")).toBe(31);
    expect(daysLeftInMonth("2028-02-28")).toBe(2);
  });

  it("computes month ranges and fractional months", () => {
    expect(monthRange("2027-01", "2027-12")).toHaveLength(12);
    expect(monthRange("2027-05", "2027-04")).toEqual([]);
    expect(monthsBetween("2027-01-01", "2028-04-01")).toBe(15);
    expect(monthsBetween("2026-12-01", "2028-04-01")).toBe(16);
    expect(monthsBetween("2027-01-16", "2027-02-01")).toBeCloseTo(16 / 31);
    expect(diffDays("2026-12-09", "2028-04-01")).toBe(479);
  });

  it("uses the Japan calendar date, not UTC or the device's time zone", () => {
    // 日本時間 2027-01-01 00:30 は 1月1日
    expect(todayISO(new Date("2027-01-01T00:30:00+09:00"))).toBe("2027-01-01");
    expect(todayISO(new Date("2026-12-31T23:59:00+09:00"))).toBe("2026-12-31");
    expect(isValidISODate("2027-02-29")).toBe(false);
    expect(isValidISODate("2028-02-29")).toBe(true);
  });
});

describe("ledger", () => {
  const s = settingsFor();

  it("transfers move money between accounts without counting as income or expense", () => {
    const { cash, main, savings, list } = accounts();
    const txs = [
      income("2027-01-05", 100000, cash.id),
      makeTransaction({ type: "transfer", date: "2027-01-06", amount: 80000, accountId: cash.id, toAccountId: savings.id }),
    ];
    const bal = accountBalances(list, txs, "2027-01-31");
    expect(bal[cash.id]).toBe(10000 + 100000 - 80000);
    expect(bal[savings.id]).toBe(300000 + 80000);
    expect(bal[main.id]).toBe(50000);
    const sum = summarizeMonth(txs, "2027-01", s);
    expect(sum.income).toBe(100000);
    expect(sum.expense).toBe(0);
    expect(sum.net).toBe(100000);
    expect(assetSummary(list, txs, "2027-01-31")).toMatchObject({ total: 460000, savings: 380000 });
  });

  it("excludes planned expenses and adjustments from actual totals", () => {
    const { main, list } = accounts();
    const txs = [
      expense("2027-01-25", 26000, main.id, { status: "planned", category: "rent", fixedCostId: "fc", period: "2027-01" }),
      makeTransaction({ type: "adjustment", date: "2027-01-10", amount: -1200, accountId: main.id }),
    ];
    const sum = summarizeMonth(txs, "2027-01", s);
    expect(sum.expense).toBe(0);
    expect(sum.plannedUnpaid).toBe(26000);
    expect(sum.net).toBe(0);
    // 予定は残高に影響しない。調整は残高のみに影響する
    expect(accountBalances(list, txs, "2027-01-31")[main.id]).toBe(50000 - 1200);
  });

  it("splits months exactly at the boundary", () => {
    const { cash } = accounts();
    const txs = [expense("2027-01-31", 1000, cash.id), expense("2027-02-01", 2000, cash.id)];
    expect(summarizeMonth(txs, "2027-01", s).expense).toBe(1000);
    expect(summarizeMonth(txs, "2027-02", s).expense).toBe(2000);
    expect(netFlow(txs, "2027-01-01", "2027-01-31")).toBe(-1000);
  });

  it("ignores transactions before the account opening date for balances but keeps them in monthly stats", () => {
    const { cash, list } = accounts("2026-12-09");
    const txs = [expense("2026-12-05", 3000, cash.id), expense("2026-12-10", 500, cash.id)];
    expect(accountBalances(list, txs, "2026-12-31")[cash.id]).toBe(10000 - 500);
    expect(summarizeMonth(txs, "2026-12", s).expense).toBe(3500);
  });

  it("ignores soft-deleted and future transactions for balances", () => {
    const { cash, list } = accounts();
    const deleted = { ...expense("2027-01-03", 999, cash.id), deletedAt: "2027-01-04T00:00:00Z" };
    const future = expense("2027-02-10", 1000, cash.id);
    expect(accountBalances(list, [deleted, future], "2027-01-31")[cash.id]).toBe(10000);
  });

  it("separates business expenses and excluded categories from living expenses", () => {
    const { main } = accounts();
    const txs = [
      expense("2027-01-03", 3000, main.id, { category: "fuel", businessSource: "uber_eats" }),
      expense("2027-01-04", 20000, main.id, { category: "wh_prep" }),
      expense("2027-01-05", 5000, main.id, { category: "social" }),
    ];
    const sum = summarizeMonth(txs, "2027-01", s);
    expect(sum.livingExpense).toBe(5000);
    expect(sum.businessExpense).toBe(3000);
    expect(sum.excludedExpense).toBe(20000);
    expect(sum.expense).toBe(28000);
  });
});
