/**
 * Google カレンダーの同期（読み込んだ予定の保存・同期の状態）。
 * 画面のどこからでも同じ状態を見られるよう、同期中かどうか・ログインが必要かをここで持つ。
 */
import * as React from "react";
import type { ISODate } from "../types";
import { getDB, type AppDB } from "../db/db";
import { replaceCalendarEvents, updateSettings } from "../db/repo";
import { fetchCalendarData, getStoredToken, GoogleError, requestToken, type StoredToken } from "./calendar";

export interface GoogleSyncState {
  syncing: boolean;
  /** トークンの期限が切れていて、ボタンを押してもう一度ログインする必要がある */
  needsAuth: boolean;
}

let state: GoogleSyncState = { syncing: false, needsAuth: false };
const listeners = new Set<() => void>();
function setState(p: Partial<GoogleSyncState>) {
  state = { ...state, ...p };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => state;

export function useGoogleSyncState(): GoogleSyncState {
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** 読んだ予定を保存し、カレンダーの一覧・最終同期日時を更新する */
export async function saveSyncResult(token: StoredToken, today: ISODate, d: AppDB = getDB()) {
  const settings = await d.settings.get("settings");
  if (!settings) throw new GoogleError("初期設定が終わっていません", "api");
  try {
    const res = await fetchCalendarData(token.accessToken, settings.google, settings, today);
    await replaceCalendarEvents(res.calendarIds, res.range, res.events, d);
    const cur = (await d.settings.get("settings")) ?? settings;
    // 同期中に選び直したカレンダーの選択は残す
    const chosen = new Map(cur.google.calendars.map((c) => [c.id, c.selected]));
    const calendars = res.calendars.map((c) => ({ ...c, selected: chosen.get(c.id) ?? c.selected }));
    await updateSettings({ google: { ...cur.google, calendars, connected: true, lastSyncAt: new Date().toISOString(), lastError: null } }, d);
    return { events: res.events.length, calendars: res.calendarIds.length };
  } catch (e) {
    const cur = await d.settings.get("settings");
    if (cur) await updateSettings({ google: { ...cur.google, lastError: e instanceof Error ? e.message : "同期できませんでした" } }, d);
    throw e;
  }
}

export type SyncOutcome = { ok: true; events: number; calendars: number } | { ok: false; reason: "busy" | "needs_auth" | "error"; message?: string };

/**
 * 今すぐ同期する。
 * interactive: ボタンを押したときの同期。トークンがなければ Google のログイン画面を開く（await の前に開く）。
 * そうでなければ（起動時・定期的な同期）、トークンがないときは「ログインが必要」にするだけ。
 */
export function syncNow(
  clientId: string,
  today: ISODate,
  opts: { interactive: boolean; prompt?: "" | "consent" | "select_account" },
): Promise<SyncOutcome> {
  if (state.syncing) return Promise.resolve({ ok: false, reason: "busy" });
  const existing = getStoredToken(clientId);
  let tokenP: Promise<StoredToken>;
  if (existing && !opts.prompt) tokenP = Promise.resolve(existing);
  else if (opts.interactive) tokenP = requestToken(clientId, opts.prompt ?? "");
  else {
    setState({ needsAuth: true });
    return Promise.resolve({ ok: false, reason: "needs_auth" });
  }
  setState({ syncing: true });
  return tokenP
    .then(async (token) => {
      setState({ needsAuth: false });
      const r = await saveSyncResult(token, today);
      return { ok: true as const, ...r };
    })
    .catch((e: unknown) => {
      if (e instanceof GoogleError && e.code === "auth") setState({ needsAuth: true });
      return { ok: false as const, reason: "error" as const, message: e instanceof Error ? e.message : "同期できませんでした" };
    })
    .finally(() => setState({ syncing: false }));
}

/** 連携を解除したときなどに状態を戻す */
export function resetGoogleSyncState() {
  setState({ syncing: false, needsAuth: false });
}
