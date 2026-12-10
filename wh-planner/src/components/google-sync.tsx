"use client";

/**
 * Google カレンダーの自動同期（アプリを開いたとき・開いている間の一定間隔・画面に戻ったとき）と、同期の状態の表示。
 * トークンの期限（約1時間）が切れていたら自動では同期せず、「同期する」ボタンを出す。
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CalendarSync, RefreshCw } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { getStoredToken, loadGoogleIdentity } from "@/lib/google/calendar";
import { syncNow, useGoogleSyncState } from "@/lib/google/sync";
import { APP_UTC_OFFSET_HOURS, todayISO } from "@/lib/calc/dates";
import { cn } from "@/lib/utils";

export function GoogleAutoSync() {
  const { ready, settings, today } = useAppData();
  const g = settings?.google;
  const active = !!(ready && g?.connected && g.clientId && g.calendars.some((c) => c.selected));
  const clientId = g?.clientId ?? "";
  const intervalMin = Math.max(5, g?.syncIntervalMinutes ?? 15);
  const lastSyncAt = g?.lastSyncAt ?? null;
  const lastRef = React.useRef<string | null>(lastSyncAt);
  const todayRef = React.useRef(today);
  React.useEffect(() => {
    lastRef.current = lastSyncAt;
    todayRef.current = today;
  }, [lastSyncAt, today]);

  React.useEffect(() => {
    if (!active) return;
    // ボタンを押したときにすぐログイン画面を開けるよう、先に読み込んでおく
    loadGoogleIdentity().catch(() => undefined);
    const due = () => {
      const last = lastRef.current ? Date.parse(lastRef.current) : 0;
      return Date.now() - last >= intervalMin * 60_000;
    };
    const run = (force: boolean) => {
      if (!todayRef.current || (!force && !due())) return;
      if (!navigator.onLine) return;
      syncNow(clientId, todayRef.current, { interactive: false }).catch(() => undefined);
    };
    // 起動時：前回の同期から1分以上たっていれば同期
    const last = lastRef.current ? Date.parse(lastRef.current) : 0;
    if (Date.now() - last > 60_000) run(true);
    const id = window.setInterval(() => run(false), 60_000);
    const onVisible = () => document.visibilityState === "visible" && run(false);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [active, clientId, intervalMin]);

  return null;
}

/** 日本時間の「12/10 14:05」 */
export function formatTimestampJa(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const date = todayISO(d);
  const j = new Date(d.getTime() + APP_UTC_OFFSET_HOURS * 3600_000);
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${j.getUTCHours()}:${String(j.getUTCMinutes()).padStart(2, "0")}`;
}

/** 「同期する」ボタン（期限切れならログイン画面を開く） */
export function SyncButton({ size = "sm", variant = "outline", label = "今すぐ同期" }: { size?: "sm" | "default"; variant?: "outline" | "default" | "ghost"; label?: string }) {
  const { settings, today } = useAppData();
  const { syncing } = useGoogleSyncState();
  const g = settings?.google;
  if (!g?.clientId) return null;
  return (
    <Button
      size={size}
      variant={variant}
      disabled={syncing}
      onClick={() => {
        syncNow(g.clientId, today, { interactive: true }).then((r) => {
          if (r.ok) toast.success(`カレンダーを同期しました（予定${r.events}件）`);
          else if (r.reason === "error") toast.error(r.message ?? "同期できませんでした");
        });
      }}
    >
      <RefreshCw className={cn(syncing && "animate-spin")} aria-hidden />
      {syncing ? "同期中…" : label}
    </Button>
  );
}

/** ホーム画面などに出す同期の状態（連携していなければ何も出さない） */
export function CalendarSyncStatus() {
  const { settings } = useAppData();
  const { needsAuth, syncing } = useGoogleSyncState();
  const g = settings?.google;
  if (!g?.connected || !g.clientId) return null;
  const token = getStoredToken(g.clientId);
  const stale = !token || needsAuth;
  return (
    <div
      className={cn(
        "mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 text-sm",
        g.lastError ? "border-warning/40 bg-warning-soft" : "bg-card",
      )}
      data-testid="calendar-sync-status"
    >
      <CalendarSync className="text-primary size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <Link href="/calendar/" className="font-medium hover:underline">
          Google カレンダー
        </Link>
        <span className="text-muted-foreground ml-2 text-xs">
          {syncing ? "同期中…" : g.lastSyncAt ? `最終同期 ${formatTimestampJa(g.lastSyncAt)}` : "まだ同期していません"}
        </span>
        {g.lastError && <p className="text-warning text-xs">{g.lastError}</p>}
        {!g.lastError && stale && !syncing && <p className="text-muted-foreground text-xs">ログインの期限（約1時間）が切れたため、自動の同期を止めています。</p>}
      </div>
      {(stale || g.lastError) && <SyncButton label="同期する" />}
    </div>
  );
}
