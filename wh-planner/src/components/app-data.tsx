"use client";

/**
 * アプリ全体のデータを IndexedDB から読み込み、変更をリアルタイムに反映する。
 * どの画面で入力しても、すべての数値が連動して再計算される。
 */
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { loadAppData } from "@/lib/db/load";
import { getDB } from "@/lib/db/db";
import { syncSchedule } from "@/lib/db/repo";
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
  const raw = useLiveQuery(() => loadAppData(getDB()), []);

  const ready = !!raw?.settings?.setupCompleted;

  // アプリを開いたとき・日付が変わったとき・固定収支やサブスク、カレンダーの予定が変わったときに、
  // 予定の収入・支出を作り直す（バックアップの復元も含め、どの画面から変えても反映される）
  const scheduleKey = React.useMemo(() => (raw?.settings ? scheduleSignature(raw) : ""), [raw]);
  React.useEffect(() => {
    if (!ready || !today) return;
    syncSchedule(today).catch((e) => console.error(e));
  }, [ready, today, scheduleKey]);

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
      subscriptions: raw.subscriptions,
      calendarRules: raw.calendarRules,
      calendarEvents: raw.calendarEvents,
      calendarOverrides: raw.calendarOverrides,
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

/** 予定の元になるデータが変わったかを判定するための文字列 */
function scheduleSignature(raw: Awaited<ReturnType<typeof loadAppData>>): string {
  const latest = (rows: { updatedAt: string }[]) => rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), "");
  const s = raw.settings!;
  return [
    s.setupDate,
    s.goal.endMonth,
    s.departureDate,
    s.google.calendars.filter((c) => c.selected).map((c) => c.id).join(","),
    raw.fixedCosts.length,
    latest(raw.fixedCosts),
    raw.subscriptions.length,
    latest(raw.subscriptions),
    raw.calendarRules.length,
    latest(raw.calendarRules),
    raw.calendarEvents.length,
    raw.calendarEvents.reduce((m, e) => (e.fetchedAt > m ? e.fetchedAt : m), ""),
    raw.calendarOverrides.length,
    latest(raw.calendarOverrides),
    raw.accounts.length,
  ].join("|");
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
