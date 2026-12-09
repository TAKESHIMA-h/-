/**
 * IndexedDB（Dexie）のスキーマ。
 * データはこの端末のブラウザ内にだけ保存され、外部には送信されない。
 */
import Dexie, { type EntityTable } from "dexie";
import type { Account, FixedCost, Fund, Settings, Transaction } from "../types";
import { migrateSettings } from "../defaults";

export const DB_NAME = "wh-planner";
/** 1: 初版 / 2: 食費・交際費の日次予算（設定に dailyBudgets を追加） */
export const SCHEMA_VERSION = 2;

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

export const TABLES = ["settings", "accounts", "transactions", "fixedCosts", "funds"] as const;
export type TableName = (typeof TABLES)[number];
