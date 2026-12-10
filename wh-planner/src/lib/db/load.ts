import type { AppData, Settings } from "../types";
import { getDB, type AppDB } from "./db";

/** 計算に使う全データを読み込む（設定がなければ settings は null） */
export async function loadAppData(d: AppDB = getDB()): Promise<Omit<AppData, "settings"> & { settings: Settings | null }> {
  const [settings, accounts, transactions, fixedCosts, funds, subscriptions, calendarRules, calendarEvents, calendarOverrides] =
    await Promise.all([
      d.settings.get("settings"),
      d.accounts.toArray(),
      d.transactions.toArray(),
      d.fixedCosts.toArray(),
      d.funds.toArray(),
      d.subscriptions.toArray(),
      d.calendarRules.toArray(),
      d.calendarEvents.toArray(),
      d.calendarOverrides.toArray(),
    ]);
  return { settings: settings ?? null, accounts, transactions, fixedCosts, funds, subscriptions, calendarRules, calendarEvents, calendarOverrides };
}
