/**
 * バックアップ（JSON / CSV の書き出し）と JSON からの復元。
 * ファイルは端末にダウンロードされるだけで、外部には送信しない。
 */
import type {
  Account,
  AppData,
  CalendarEvent,
  CalendarOverride,
  CalendarRule,
  FixedCost,
  Fund,
  Settings,
  Subscription,
  Transaction,
} from "../types";
import { getDB, SCHEMA_VERSION, TABLES, type AppDB } from "./db";
import { nowTs } from "../defaults";
import {
  ACCOUNT_KIND_LABELS,
  EXPENSE_CATEGORY_LABELS,
  INCOME_KIND_LABELS,
  INCOME_SOURCE_LABELS,
} from "../constants";
import { isValidISODate, todayISO } from "../calc/dates";
import { createDefaultSettings, migrateSettings, normalizeRecurring } from "../defaults";

export const BACKUP_APP_ID = "wh-planner";

export interface BackupFile {
  app: typeof BACKUP_APP_ID;
  schemaVersion: number;
  exportedAt: string;
  data: {
    settings: Settings[];
    accounts: Account[];
    transactions: Transaction[];
    fixedCosts: FixedCost[];
    funds: Fund[];
    subscriptions: Subscription[];
    calendarRules: CalendarRule[];
    calendarEvents: CalendarEvent[];
    calendarOverrides: CalendarOverride[];
  };
}

export async function exportBackup(d: AppDB = getDB()): Promise<BackupFile> {
  const [settings, accounts, transactions, fixedCosts, funds, subscriptions, calendarRules, calendarEvents, calendarOverrides] =
    await Promise.all([
      d.settings.toArray(),
      d.accounts.toArray(),
      d.transactions.toArray(),
      d.fixedCosts.toArray(),
      d.funds.toArray(),
      d.subscriptions.toArray(),
      d.calendarRules.toArray(),
      d.calendarEvents.toArray(),
      d.calendarOverrides.toArray(),
    ]);
  return {
    app: BACKUP_APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowTs(),
    // 論理削除済みのレコードも含める（同期・復元で削除状態を保つため）
    data: { settings, accounts, transactions, fixedCosts, funds, subscriptions, calendarRules, calendarEvents, calendarOverrides },
  };
}

export class BackupFormatError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function checkMeta(r: unknown, table: string, i: number): asserts r is { id: string } {
  if (!isObj(r) || typeof r.id !== "string" || typeof r.updatedAt !== "string") {
    throw new BackupFormatError(`${table} の ${i + 1} 件目の形式が正しくありません`);
  }
}

/** バックアップファイルを検証して返す（不正なら例外） */
export function parseBackup(text: string): BackupFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BackupFormatError("JSON として読み込めませんでした");
  }
  if (!isObj(json) || json.app !== BACKUP_APP_ID || !isObj(json.data)) {
    throw new BackupFormatError("このアプリのバックアップファイルではありません");
  }
  if (typeof json.schemaVersion !== "number" || json.schemaVersion > SCHEMA_VERSION) {
    throw new BackupFormatError("新しいバージョンのアプリで作られたバックアップです。アプリを更新してください");
  }
  const data = json.data as Record<string, unknown>;
  for (const table of ["settings", "accounts", "transactions", "fixedCosts", "funds"] as const) {
    if (!Array.isArray(data[table])) throw new BackupFormatError(`${table} が見つかりません`);
    (data[table] as unknown[]).forEach((r, i) => checkMeta(r, table, i));
  }
  for (const [i, t] of (data.transactions as Transaction[]).entries()) {
    if (!isValidISODate(t.date) || typeof t.amount !== "number" || !Number.isFinite(t.amount)) {
      throw new BackupFormatError(`取引の ${i + 1} 件目（日付・金額）が正しくありません`);
    }
  }
  // v3 で増えた表は、古いバックアップでは空として扱う
  for (const table of ["subscriptions", "calendarRules", "calendarEvents", "calendarOverrides"] as const) {
    if (data[table] === undefined) data[table] = [];
    if (!Array.isArray(data[table])) throw new BackupFormatError(`${table} の形式が正しくありません`);
    (data[table] as unknown[]).forEach((r, i) => {
      if (!isObj(r) || typeof r.id !== "string") throw new BackupFormatError(`${table} の ${i + 1} 件目の形式が正しくありません`);
    });
  }
  // 古い形式の設定は先に新しい形にしてから、足りない項目を初期値で補う
  const settings = (data.settings as Settings[]).map((s) => ({ ...createDefaultSettings(s.createdAt), ...migrateSettings(s) }));
  const today = todayISO();
  const fixedCosts = (data.fixedCosts as FixedCost[]).map((f) => {
    const auto = f.autoConfirm ?? f.category === "rent";
    return { ...normalizeRecurring(f), autoConfirm: auto, autoConfirmFrom: f.autoConfirmFrom ?? (auto && f.autoConfirm === undefined ? today : null) };
  });
  return { ...(json as unknown as BackupFile), data: { ...(json.data as BackupFile["data"]), settings, fixedCosts } };
}

/** バックアップで全データを置き換える */
export async function restoreBackup(file: BackupFile, d: AppDB = getDB()) {
  const tables = TABLES.map((t) => d.table(t));
  await d.transaction("rw", tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
    for (const t of TABLES) await d.table(t).bulkPut(file.data[t] ?? []);
  });
}

export async function markBackedUp(d: AppDB = getDB()) {
  const s = await d.settings.get("settings");
  if (s) await d.settings.put({ ...s, lastBackupAt: nowTs(), updatedAt: nowTs() });
}

/** すべてのデータを削除する */
export async function wipeAll(d: AppDB = getDB()) {
  const tables = TABLES.map((t) => d.table(t));
  await d.transaction("rw", tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
  });
}

// ---------------------------------------------------------------- CSV

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // 表計算ソフトで数式として解釈されないようにする
  const safe = /^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const TYPE_LABELS: Record<Transaction["type"], string> = {
  income: "収入",
  expense: "支出",
  transfer: "口座間移動",
  adjustment: "残高調整",
};

export function transactionsToCsv(data: Pick<AppData, "transactions" | "accounts">): string {
  const accName = (id: string | null) => {
    if (!id) return "";
    const a = data.accounts.find((x) => x.id === id);
    return a ? `${a.name}` : "";
  };
  const accKind = (id: string | null) => {
    const a = data.accounts.find((x) => x.id === id);
    return a ? ACCOUNT_KIND_LABELS[a.kind] : "";
  };
  const header = [
    "日付",
    "種類",
    "状態",
    "金額",
    "収入源",
    "区分",
    "カテゴリー",
    "必要経費（収入源）",
    "口座",
    "口座の種類",
    "移動先口座",
    "勤務時間",
    "源泉徴収などの差引額",
    "メモ",
    "ID",
  ];
  const rows = data.transactions
    .filter((t) => t.deletedAt === null)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
    .map((t) => [
      t.date,
      TYPE_LABELS[t.type],
      t.status === "planned" ? "予定" : "確定",
      t.amount,
      t.incomeSource ? INCOME_SOURCE_LABELS[t.incomeSource] : "",
      t.incomeKind ? INCOME_KIND_LABELS[t.incomeKind] : "",
      t.category ? EXPENSE_CATEGORY_LABELS[t.category] : "",
      t.businessSource ? INCOME_SOURCE_LABELS[t.businessSource] : "",
      accName(t.accountId),
      accKind(t.accountId),
      accName(t.toAccountId),
      t.hours ?? "",
      t.withheld ?? "",
      t.memo,
      t.id,
    ]);
  // Excel で文字化けしないよう BOM を付ける
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** ブラウザでファイルとしてダウンロードさせる */
export function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
