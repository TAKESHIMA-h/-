import type { Account, AppData, Settings, Transaction } from "@/lib/types";
import { createDefaultSettings, makeAccount, makeTransaction } from "@/lib/defaults";

export function settingsFor(patch: Partial<Settings> = {}): Settings {
  return { ...createDefaultSettings("2026-12-01T00:00:00.000Z"), setupCompleted: true, setupDate: "2026-12-01", ...patch };
}

export function accounts(openingDate = "2026-12-01"): { cash: Account; main: Account; savings: Account; list: Account[] } {
  const cash = makeAccount({ name: "現金", kind: "cash", openingBalance: 10000, openingDate, sortOrder: 0 });
  const main = makeAccount({ name: "メイン", kind: "bank_main", openingBalance: 50000, openingDate, sortOrder: 1 });
  const savings = makeAccount({ name: "貯金", kind: "bank_savings", openingBalance: 300000, openingDate, sortOrder: 2 });
  return { cash, main, savings, list: [cash, main, savings] };
}

let seq = 0;
export function income(date: string, amount: number, accountId: string, patch: Partial<Transaction> = {}): Transaction {
  return makeTransaction({
    type: "income",
    date,
    amount,
    accountId,
    incomeSource: "fishing_port",
    incomeKind: "salary",
    id: `inc-${++seq}`,
    ...patch,
  });
}

export function expense(date: string, amount: number, accountId: string, patch: Partial<Transaction> = {}): Transaction {
  return makeTransaction({ type: "expense", date, amount, accountId, category: "food", id: `exp-${++seq}`, ...patch });
}

export function appData(p: Partial<AppData> & { settings: Settings }): AppData {
  return {
    accounts: [],
    transactions: [],
    fixedCosts: [],
    funds: [],
    subscriptions: [],
    calendarRules: [],
    calendarEvents: [],
    calendarOverrides: [],
    ...p,
  };
}
