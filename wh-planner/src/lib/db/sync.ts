/**
 * 将来の複数端末同期（Supabase など）のための土台。
 *
 * 各レコードは id・updatedAt・deletedAt を持つので、
 *   1. collectChanges(since) で前回同期以降に変わったレコードを集めてサーバーへ送る
 *   2. サーバーから受け取った変更を applyChanges で取り込む（updatedAt が新しい方を採用）
 * という差分同期ができる。現時点ではアダプターの実装はなく、外部への送信は一切行わない。
 */
import type { Account, CalendarRule, FixedCost, Fund, Settings, Subscription, Timestamp, Transaction } from "../types";
import { getDB, type AppDB } from "./db";

export interface ChangeSet {
  settings: Settings[];
  accounts: Account[];
  transactions: Transaction[];
  fixedCosts: FixedCost[];
  funds: Fund[];
  subscriptions: Subscription[];
  calendarRules: CalendarRule[];
}

/** 同期先の実装が満たすべきインターフェース（例: SupabaseSyncAdapter） */
export interface SyncAdapter {
  pull(since: Timestamp | null): Promise<ChangeSet>;
  push(changes: ChangeSet): Promise<void>;
}

export async function collectChanges(since: Timestamp | null, d: AppDB = getDB()): Promise<ChangeSet> {
  const pick = async <T extends { updatedAt: string }>(rows: Promise<T[]>) =>
    (await rows).filter((r) => since === null || r.updatedAt > since);
  return {
    settings: await pick(d.settings.toArray()),
    accounts: await pick(d.accounts.toArray()),
    transactions: await pick(d.transactions.toArray()),
    fixedCosts: await pick(d.fixedCosts.toArray()),
    funds: await pick(d.funds.toArray()),
    subscriptions: await pick(d.subscriptions.toArray()),
    calendarRules: await pick(d.calendarRules.toArray()),
  };
}

/** 後勝ち（updatedAt が新しい方）で取り込む */
export function mergeLww<T extends { id: string; updatedAt: string }>(local: T[], remote: T[]): T[] {
  const map = new Map(local.map((r) => [r.id, r]));
  const changed: T[] = [];
  for (const r of remote) {
    const cur = map.get(r.id);
    if (!cur || r.updatedAt > cur.updatedAt) changed.push(r);
  }
  return changed;
}

export async function applyChanges(changes: ChangeSet, d: AppDB = getDB()) {
  await d.transaction("rw", [d.settings, d.accounts, d.transactions, d.fixedCosts, d.funds, d.subscriptions, d.calendarRules], async () => {
    await d.settings.bulkPut(mergeLww(await d.settings.toArray(), changes.settings));
    await d.accounts.bulkPut(mergeLww(await d.accounts.toArray(), changes.accounts));
    await d.transactions.bulkPut(mergeLww(await d.transactions.toArray(), changes.transactions));
    await d.fixedCosts.bulkPut(mergeLww(await d.fixedCosts.toArray(), changes.fixedCosts));
    await d.funds.bulkPut(mergeLww(await d.funds.toArray(), changes.funds));
    await d.subscriptions.bulkPut(mergeLww(await d.subscriptions.toArray(), changes.subscriptions ?? []));
    await d.calendarRules.bulkPut(mergeLww(await d.calendarRules.toArray(), changes.calendarRules ?? []));
  });
}

export async function syncWith(adapter: SyncAdapter, lastSyncedAt: Timestamp | null, d: AppDB = getDB()) {
  const remote = await adapter.pull(lastSyncedAt);
  await applyChanges(remote, d);
  await adapter.push(await collectChanges(lastSyncedAt, d));
}
