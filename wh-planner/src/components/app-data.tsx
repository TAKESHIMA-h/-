"use client";

/**
 * アプリ全体のデータを IndexedDB から読み込み、変更をリアルタイムに反映する。
 * どの画面で入力しても、すべての数値が連動して再計算される。
 */
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getDB } from "@/lib/db/db";
import { ensurePlannedFixedCosts } from "@/lib/db/repo";
import { todayISO } from "@/lib/calc/dates";
import { computeSnapshot, type Snapshot } from "@/lib/calc/snapshot";
import type { AppData, Settings } from "@/lib/types";

interface AppDataContextValue {
  /** IndexedDB の読み込みが終わったか */
  loaded: boolean;
  /** 初期設定が終わっているか */
  ready: boolean;
  settings: Settings | null;
  data: AppData | null;
  today: string;
  snapshot: Snapshot | null;
}

const Ctx = React.createContext<AppDataContextValue | null>(null);

function useToday(): string {
  const [today, setToday] = React.useState<string>("");
  React.useEffect(() => {
    const update = () => setToday((prev) => {
      const t = todayISO();
      return prev === t ? prev : t;
    });
    update();
    const id = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, []);
  return today;
}

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const today = useToday();
  const raw = useLiveQuery(async () => {
    const db = getDB();
    const [settings, accounts, transactions, fixedCosts, funds] = await Promise.all([
      db.settings.get("settings"),
      db.accounts.toArray(),
      db.transactions.toArray(),
      db.fixedCosts.toArray(),
      db.funds.toArray(),
    ]);
    return { settings: settings ?? null, accounts, transactions, fixedCosts, funds };
  }, []);

  const ready = !!raw?.settings?.setupCompleted;

  // 月が変わったら（アプリを開いたら）固定費の予定支出を自動登録する
  React.useEffect(() => {
    if (!ready || !today) return;
    ensurePlannedFixedCosts(today).catch((e) => console.error(e));
  }, [ready, today]);

  // ブラウザにデータを消されにくくする（対応ブラウザのみ）
  React.useEffect(() => {
    if (!ready) return;
    navigator.storage?.persist?.().catch(() => undefined);
  }, [ready]);

  const value = React.useMemo<AppDataContextValue>(() => {
    if (!raw || !today) {
      return { loaded: false, ready: false, settings: null, data: null, today, snapshot: null };
    }
    if (!raw.settings) {
      return { loaded: true, ready: false, settings: null, data: null, today, snapshot: null };
    }
    const data: AppData = {
      settings: raw.settings,
      accounts: raw.accounts,
      transactions: raw.transactions,
      fixedCosts: raw.fixedCosts,
      funds: raw.funds,
    };
    return {
      loaded: true,
      ready: raw.settings.setupCompleted,
      settings: raw.settings,
      data,
      today,
      snapshot: raw.settings.setupCompleted ? computeSnapshot(data, today) : null,
    };
  }, [raw, today]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppData(): AppDataContextValue {
  const v = React.useContext(Ctx);
  if (!v) throw new Error("useAppData must be used inside AppDataProvider");
  return v;
}

/** 初期設定済みの画面用。読み込み前は null */
export function useReadyData(): { data: AppData; snapshot: Snapshot; today: string } | null {
  const v = useAppData();
  if (!v.ready || !v.data || !v.snapshot) return null;
  return { data: v.data, snapshot: v.snapshot, today: v.today };
}
