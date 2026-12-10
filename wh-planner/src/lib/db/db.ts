/**
 * IndexedDB（Dexie）のスキーマ。
 * データはこの端末のブラウザ内にだけ保存され、外部には送信されない。
 */
import Dexie, { type EntityTable } from "dexie";
import type {
  Account,
  CalendarEvent,
  CalendarOverride,
  CalendarRule,
  FixedCost,
  Fund,
  Settings,
  Subscription,
  Transaction,
} from "../types";
import { migrateSettings } from "../defaults";
import { upgradeToV3 } from "./migrations";

export const DB_NAME = "wh-planner";
/**
 * 1: 初版 / 2: 食費・交際費の日次予算（設定に dailyBudgets を追加）
 * 3: 固定収支（収入・くり返し頻度）、サブスク、Googleカレンダー連携、CSV 取り込み、収入目標
 */
export const SCHEMA_VERSION = 3;

export interface MetaRow {
  key: string;
  value: unknown;
}

export class AppDB extends Dexie {
  settings!: EntityTable<Settings, "id">;
  accounts!: EntityTable<Account, "id">;
  transactions!: EntityTable<Transaction, "id">;
  fixedCosts!: EntityTable<FixedCost, "id">;
  funds!: EntityTable<Fund, "id">;
  meta!: EntityTable<MetaRow, "key">;
  subscriptions!: EntityTable<Subscription, "id">;
  calendarRules!: EntityTable<CalendarRule, "id">;
  calendarEvents!: EntityTable<CalendarEvent, "id">;
  calendarOverrides!: EntityTable<CalendarOverride, "id">;

  constructor(name = DB_NAME) {
    super(name);
    this.version(1).stores({
      settings: "id",
      accounts: "id, updatedAt",
      transactions: "id, date, type, status, fixedCostId, updatedAt",
      fixedCosts: "id, updatedAt",
      funds: "id, updatedAt",
      meta: "key",
    });
    // 既存の記録はそのまま。設定に日次予算を加える
    this.version(2)
      .stores({})
      .upgrade((tx) =>
        tx
          .table("settings")
          .toCollection()
          .modify((s: Settings) => {
            const next = migrateSettings(s);
            s.dailyBudgets = next.dailyBudgets;
            s.categoryBudgets = next.categoryBudgets;
          }),
      );
    // 既存の記録はそのまま。新しい表を加え、固定費を固定収支の形にする
    this.version(3)
      .stores({
        transactions: "id, date, type, status, fixedCostId, subscriptionId, calendarRuleId, importKey, updatedAt",
        subscriptions: "id, updatedAt",
        calendarRules: "id, updatedAt",
        calendarEvents: "id, calendarId, startDate",
        calendarOverrides: "id",
      })
      .upgrade((tx) => upgradeToV3(tx));
  }
}

let instance: AppDB | null = null;

/** ブラウザ上の共有インスタンス */
export function getDB(): AppDB {
  if (!instance) instance = new AppDB();
  return instance;
}

/** テスト用：別のインスタンスに差し替える */
export function setDB(db: AppDB | null) {
  instance = db;
}

export const TABLES = [
  "settings",
  "accounts",
  "transactions",
  "fixedCosts",
  "funds",
  "subscriptions",
  "calendarRules",
  "calendarEvents",
  "calendarOverrides",
] as const;
export type TableName = (typeof TABLES)[number];
