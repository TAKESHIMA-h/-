/**
 * Google カレンダー連携（読み取り専用）。
 *
 * - サーバーを使わず、ブラウザから直接 Google にアクセスする（Google Identity Services のトークン方式）。
 * - 使う権限は「カレンダーの一覧の閲覧」と「予定の閲覧」だけ。カレンダーを書き換える権限は求めない。
 * - Google に送るのはログイン・許可の手続きと、予定を読むための問い合わせ（カレンダー ID と期間）だけ。
 *   家計のデータは送らない。
 * - アクセストークンは約1時間で切れる。切れたあとに新しく受け取るには、画面のボタンを押す必要がある
 *   （ブラウザがボタン操作なしのログイン画面を止めるため）。
 */
import type { CalendarEvent, CalendarInfo, GoogleCalendarSettings, ISODate, Settings, Timestamp } from "../types";
import { addDays, todayISO } from "../calc/dates";
import { scheduleWindow } from "../calc/schedule";

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
] as const;

const GIS_SRC = "https://accounts.google.com/gsi/client";
const API = "https://www.googleapis.com/calendar/v3";
const TOKEN_KEY = "wh-planner:google-token";

// ---------------------------------------------------------------- Google Identity Services の型（使う部分だけ）

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}
interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    prompt?: string;
    include_granted_scopes?: boolean;
    callback: (resp: TokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }): TokenClient;
  hasGrantedAllScopes(resp: TokenResponse, first: string, ...rest: string[]): boolean;
  revoke(token: string, done?: () => void): void;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } };
  }
}

export class GoogleError extends Error {
  constructor(
    message: string,
    readonly code: "no_client_id" | "load_failed" | "popup" | "denied" | "scope" | "auth" | "api" | "network",
  ) {
    super(message);
    this.name = "GoogleError";
  }
}

// ---------------------------------------------------------------- ライブラリの読み込み

let gisPromise: Promise<GoogleOAuth2> | null = null;

const oauth2 = () => (typeof window !== "undefined" ? window.google?.accounts?.oauth2 : undefined);

/** Google のログイン用ライブラリを読み込む（連携を使うときだけ） */
export function loadGoogleIdentity(): Promise<GoogleOAuth2> {
  const ready = oauth2();
  if (ready) return Promise.resolve(ready);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<GoogleOAuth2>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => {
      const o = oauth2();
      if (o) resolve(o);
      else reject(new GoogleError("Google のログイン機能を読み込めませんでした", "load_failed"));
    };
    s.onerror = () => {
      gisPromise = null;
      s.remove();
      reject(new GoogleError("Google のログイン機能を読み込めませんでした。インターネット接続を確認してください", "load_failed"));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

// ---------------------------------------------------------------- アクセストークン

export interface StoredToken {
  accessToken: string;
  /** ミリ秒 */
  expiresAt: number;
  clientId: string;
}

/** 有効なアクセストークン（期限の1分前までを有効とする） */
export function getStoredToken(clientId: string): StoredToken | null {
  if (typeof localStorage === "undefined" || !clientId) return null;
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as StoredToken;
    if (t.clientId !== clientId || !t.accessToken || t.expiresAt - 60_000 < Date.now()) return null;
    return t;
  } catch {
    return null;
  }
}

export function clearStoredToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 何もしない */
  }
}

function storeToken(t: StoredToken) {
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
  } catch {
    /* 保存できなくても、このあとの同期には使える */
  }
}

/**
 * Google のログイン画面を開いてアクセストークンを受け取る。
 * ブラウザにポップアップを止められないよう、ボタンを押したときに（await の前に）呼ぶこと。
 */
export function requestToken(clientId: string, prompt: "" | "consent" | "select_account" = ""): Promise<StoredToken> {
  if (!clientId.trim()) return Promise.reject(new GoogleError("クライアント ID を入力してください", "no_client_id"));
  const start = (o: GoogleOAuth2) =>
    new Promise<StoredToken>((resolve, reject) => {
      const client = o.initTokenClient({
        client_id: clientId.trim(),
        scope: GOOGLE_SCOPES.join(" "),
        prompt,
        include_granted_scopes: false,
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(
              new GoogleError(
                resp.error === "access_denied" ? "カレンダーの読み取りが許可されませんでした" : `Google のログインに失敗しました（${resp.error_description ?? resp.error ?? "不明なエラー"}）`,
                resp.error === "access_denied" ? "denied" : "auth",
              ),
            );
            return;
          }
          if (!o.hasGrantedAllScopes(resp, GOOGLE_SCOPES[0], GOOGLE_SCOPES[1])) {
            reject(new GoogleError("「カレンダーの一覧」と「予定」の両方の閲覧を許可してください", "scope"));
            return;
          }
          const t: StoredToken = { accessToken: resp.access_token, expiresAt: Date.now() + Number(resp.expires_in ?? 3600) * 1000, clientId: clientId.trim() };
          storeToken(t);
          resolve(t);
        },
        error_callback: (err) => {
          reject(
            new GoogleError(
              err.type === "popup_failed_to_open"
                ? "ログイン画面を開けませんでした。ブラウザのポップアップを許可してください"
                : err.type === "popup_closed"
                  ? "ログイン画面が閉じられました"
                  : `Google のログインに失敗しました（${err.message ?? err.type ?? "不明なエラー"}）`,
              "popup",
            ),
          );
        },
      });
      client.requestAccessToken();
    });
  const ready = oauth2();
  // 読み込み済みなら、その場でログイン画面を開く（ボタン操作のうちに開かないとポップアップが止められる）
  return ready ? start(ready) : loadGoogleIdentity().then(start);
}

/** Google に許可の取り消しを伝え、トークンを消す */
export async function revokeToken(clientId: string) {
  const t = getStoredToken(clientId);
  clearStoredToken();
  if (!t) return;
  try {
    const o = await loadGoogleIdentity();
    await new Promise<void>((resolve) => o.revoke(t.accessToken, () => resolve()));
  } catch {
    /* 取り消しに失敗しても、このアプリからは使わない */
  }
}

// ---------------------------------------------------------------- Calendar API（読み取りだけ）

async function apiGet<T>(path: string, token: string, params: Record<string, string>): Promise<T> {
  const url = `${API}${path}?${new URLSearchParams(params).toString()}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  } catch {
    throw new GoogleError("Google に接続できませんでした。インターネット接続を確認してください", "network");
  }
  if (res.status === 401) {
    clearStoredToken();
    throw new GoogleError("Google のログインの期限が切れました。もう一度「同期」を押してください", "auth");
  }
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) msg = `${res.status}: ${body.error.message}`;
    } catch {
      /* 本文なし */
    }
    if (res.status === 403) throw new GoogleError(`カレンダーを読めませんでした（${msg}）。Google Cloud で Calendar API が有効か確認してください`, "api");
    throw new GoogleError(`カレンダーを読めませんでした（${msg}）`, "api");
  }
  return (await res.json()) as T;
}

interface RawCalendar {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  primary?: boolean;
}

/** 自分が見られるカレンダーの一覧。以前の選択は引き継ぎ、初めてなら「メインのカレンダー」だけを選ぶ */
export async function fetchCalendarList(token: string, previous: CalendarInfo[]): Promise<CalendarInfo[]> {
  const out: RawCalendar[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await apiGet<{ items?: RawCalendar[]; nextPageToken?: string }>("/users/me/calendarList", token, {
      minAccessRole: "reader",
      maxResults: "250",
      fields: "items(id,summary,summaryOverride,backgroundColor,primary),nextPageToken",
      ...(pageToken ? { pageToken } : {}),
    });
    out.push(...(r.items ?? []));
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
  const prev = new Map(previous.map((c) => [c.id, c]));
  const first = previous.length === 0;
  return out
    .map((c) => ({
      id: c.id,
      summary: c.summaryOverride || c.summary || c.id,
      color: c.backgroundColor ?? null,
      primary: !!c.primary,
      selected: first ? !!c.primary : (prev.get(c.id)?.selected ?? false),
    }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.summary.localeCompare(b.summary, "ja"));
}

export interface RawEvent {
  id: string;
  status?: string;
  summary?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  recurringEventId?: string;
  updated?: string;
}

/** 期間内の予定（繰り返し予定は1回ずつに展開される。削除された予定は含まない） */
export async function fetchEvents(token: string, calendarId: string, from: ISODate, to: ISODate): Promise<RawEvent[]> {
  const out: RawEvent[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < 20; i++) {
    const r = await apiGet<{ items?: RawEvent[]; nextPageToken?: string }>(`/calendars/${encodeURIComponent(calendarId)}/events`, token, {
      singleEvents: "true",
      orderBy: "startTime",
      timeMin: `${from}T00:00:00+09:00`,
      timeMax: `${addDays(to, 1)}T00:00:00+09:00`,
      timeZone: "Asia/Tokyo",
      maxResults: "2500",
      fields: "items(id,status,summary,start,end,recurringEventId,updated),nextPageToken",
      ...(pageToken ? { pageToken } : {}),
    });
    out.push(...(r.items ?? []));
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

/** Google の予定 → アプリに保存する形 */
export function toCalendarEvent(raw: RawEvent, calendarId: string, fetchedAt: Timestamp): CalendarEvent | null {
  if (!raw.id || raw.status === "cancelled" || !raw.start) return null;
  const allDay = !!raw.start.date && !raw.start.dateTime;
  let startDate: ISODate;
  if (allDay) startDate = raw.start.date!;
  else if (raw.start.dateTime) {
    const d = new Date(raw.start.dateTime);
    if (Number.isNaN(d.getTime())) return null;
    startDate = todayISO(d);
  } else return null;
  return {
    id: `${calendarId}::${raw.id}`,
    calendarId,
    eventId: raw.id,
    summary: raw.summary ?? "",
    allDay,
    startDate,
    start: allDay ? null : (raw.start.dateTime ?? null),
    end: allDay ? null : (raw.end?.dateTime ?? null),
    recurringEventId: raw.recurringEventId ?? null,
    updated: raw.updated ?? fetchedAt,
    fetchedAt,
  };
}

/** 予定を読む期間：記録を始めた日の2か月前（前月分の給料のため）〜予定を作る期間の終わり */
export function syncRange(settings: Pick<Settings, "setupDate" | "goal" | "departureDate">, today: ISODate): { from: ISODate; to: ISODate } {
  const base = settings.setupDate && settings.setupDate < today ? settings.setupDate : today;
  const w = scheduleWindow(settings, today);
  return { from: addDays(base, -62), to: w?.to ?? addDays(today, 400) };
}

export interface SyncResult {
  calendars: CalendarInfo[];
  events: CalendarEvent[];
  range: { from: ISODate; to: ISODate };
  /** 予定を読んだカレンダー */
  calendarIds: string[];
}

/** カレンダーの一覧と、選んだカレンダーの予定を読む（保存はしない） */
export async function fetchCalendarData(
  token: string,
  google: GoogleCalendarSettings,
  settings: Pick<Settings, "setupDate" | "goal" | "departureDate">,
  today: ISODate,
): Promise<SyncResult> {
  const calendars = await fetchCalendarList(token, google.calendars);
  const selected = calendars.filter((c) => c.selected);
  const range = syncRange(settings, today);
  const fetchedAt = new Date().toISOString();
  const events: CalendarEvent[] = [];
  for (const c of selected) {
    const raw = await fetchEvents(token, c.id, range.from, range.to);
    for (const r of raw) {
      const e = toCalendarEvent(r, c.id, fetchedAt);
      if (e) events.push(e);
    }
  }
  return { calendars, events, range, calendarIds: selected.map((c) => c.id) };
}
