/**
 * IndexedDB（Dexie）のスキーマ。
 * データはこの端末のブラウザ内にだけ保存され、外部には送信されない。
 */
import Dexie, { type EntityTable } from "dexie";
import type { Account, FixedCost, Fund, Settings, Transaction } from "../types";

export const DB_NAME = "wh-planner";
export const SCHEMA_VERSION = 1;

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
    this.version(SCHEMA_VERSION).stores({
      settings: "id",
      accounts: "id, updatedAt",
      transactions: "id, date, type, status, fixedCostId, updatedAt",
      fixedCosts: "id, updatedAt",
      funds: "id, updatedAt",
      meta: "key",
    });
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
