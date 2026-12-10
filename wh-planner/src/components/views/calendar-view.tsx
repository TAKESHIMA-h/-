"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, CalendarPlus, ExternalLink, Link2Off, LogIn, Pencil, Plus, ShieldCheck, TriangleAlert } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/common/field";
import { AmountInput } from "@/components/common/amount-input";
import { StatTile } from "@/components/common/stat";
import { CalendarRuleDialog, paydayText } from "@/components/forms/calendar-rule-dialog";
import { formatTimestampJa, SyncButton } from "@/components/google-sync";
import { EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import type { CalendarEvent, CalendarRule } from "@/lib/types";
import { addDays, APP_UTC_OFFSET_HOURS, formatDateJa, monthOf, weekdayJa } from "@/lib/calc/dates";
import { calendarItems, matchRule, normalizeTitle, type CalendarItem } from "@/lib/calc/schedule";
import { clearCalendarEvents, reorderCalendarRules, setCalendarOverride, setCalendarRuleEnabled, updateSettings, ValidationError, type CalendarRuleInput } from "@/lib/db/repo";
import { GOOGLE_SCOPES, loadGoogleIdentity, revokeToken } from "@/lib/google/calendar";
import { resetGoogleSyncState, syncNow, useGoogleSyncState } from "@/lib/google/sync";
import { yen } from "@/lib/format";
import { cn } from "@/lib/utils";

const jstTime = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + APP_UTC_OFFSET_HOURS * 3600_000);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const eventTime = (e: CalendarEvent) => (e.allDay || !e.start || !e.end ? "終日" : `${jstTime(e.start)}〜${jstTime(e.end)}`);

export function CalendarView() {
  const ctx = useReadyData();
  const sync = useGoogleSyncState();
  const [editing, setEditing] = React.useState<{ rule: CalendarRule | null; preset?: Partial<CalendarRuleInput> } | null>(null);
  const [overriding, setOverriding] = React.useState<CalendarItem | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);
  const [clientIdDraft, setClientIdDraft] = React.useState<string | null>(null);
  const [showUnmatched, setShowUnmatched] = React.useState(false);
  const g = ctx?.data.settings.google;
  // ログインのボタンを押したときにすぐ開けるよう、クライアント ID があれば先に読み込む
  React.useEffect(() => {
    if (g?.clientId) loadGoogleIdentity().catch(() => undefined);
  }, [g?.clientId]);
  if (!ctx || !g) return null;
  const { data, today } = ctx;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const clientId = clientIdDraft ?? g.clientId;
  const rules = data.calendarRules.filter((r) => r.deletedAt === null).sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
  const selectedIds = new Set(g.calendars.filter((c) => c.selected).map((c) => c.id));
  const items = calendarItems(data);
  const month = monthOf(today);

  // ---- 接続
  const connect = () => {
    const id = clientId.trim();
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) {
      toast.error("クライアント ID の形が違います（…apps.googleusercontent.com で終わる文字列）");
      return;
    }
    // ボタンを押したその場でログイン画面を開く（保存は後）
    const p = syncNow(id, today, { interactive: true, prompt: g.connected ? "" : "consent" });
    if (id !== g.clientId) updateSettings({ google: { ...g, clientId: id } }).catch(console.error);
    p.then((r) => {
      if (r.ok) {
        setClientIdDraft(null);
        toast.success(r.calendars ? `接続しました（予定${r.events}件）` : "接続しました。使うカレンダーを選んでください");
      } else if (r.reason === "error") toast.error(r.message ?? "接続できませんでした");
    });
  };
  const disconnect = async () => {
    await revokeToken(g.clientId);
    await clearCalendarEvents();
    await updateSettings({ google: { ...g, connected: false, calendars: [], lastSyncAt: null, lastError: null } });
    resetGoogleSyncState();
    setConfirmDisconnect(false);
    toast("連携を解除しました（確定済みの記録は残しています）");
  };
  const toggleCalendar = async (id: string, on: boolean) => {
    await updateSettings({ google: { ...g, calendars: g.calendars.map((c) => (c.id === id ? { ...c, selected: on } : c)) } });
    if (on) {
      const r = await syncNow(g.clientId, today, { interactive: false });
      if (!r.ok && r.reason === "needs_auth") toast("「今すぐ同期」を押すと、このカレンダーの予定を読み込みます");
    }
  };

  // ---- ルール
  const move = async (i: number, dir: -1 | 1) => {
    const ids = rules.map((r) => r.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await reorderCalendarRules(ids, today);
  };
  const ruleCount = (r: CalendarRule) => items.filter((it) => it.rule.id === r.id && it.workDate >= today).length;
  const missing = (r: CalendarRule) =>
    r.enabled &&
    ((r.amountMode === "hourly" && r.hourlyRate <= 0) || (r.amountMode === "fixed" && r.fixedAmount <= 0));

  // ---- 予定
  const horizon = addDays(today, 45);
  const upcoming = items.filter((it) => it.workDate >= addDays(today, -7) && it.workDate <= horizon).sort((a, b) => a.workDate.localeCompare(b.workDate));
  const selectedEvents = data.calendarEvents.filter((e) => selectedIds.has(e.calendarId));
  const unmatched = (() => {
    const m = new Map<string, { title: string; count: number; next: string }>();
    for (const e of selectedEvents) {
      if (e.startDate < addDays(today, -30) || e.startDate > horizon || !e.summary.trim()) continue;
      if (matchRule(e, rules)) continue;
      const k = normalizeTitle(e.summary);
      const cur = m.get(k);
      if (cur) {
        cur.count++;
        if (e.startDate >= today && (cur.next < today || e.startDate < cur.next)) cur.next = e.startDate;
      } else m.set(k, { title: e.summary, count: 1, next: e.startDate });
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  })();

  // 今月の見込み（支払日が今月のもの）
  const monthItems = items.filter((it) => monthOf(it.payDate) === month && !it.excluded && it.amount.amount !== null);
  const monthIncome = monthItems.filter((it) => it.rule.type === "income").reduce((s, it) => s + (it.amount.amount ?? 0), 0);
  const monthExpense = monthItems.filter((it) => it.rule.type === "expense").reduce((s, it) => s + (it.amount.amount ?? 0), 0);
  const bySource = new Map<string, { label: string; amount: number; count: number; target: number }>();
  for (const it of monthItems) {
    if (it.rule.type !== "income" || !it.rule.incomeSource) continue;
    const src = it.rule.incomeSource;
    const cur = bySource.get(src) ?? { label: INCOME_SOURCE_LABELS[src], amount: 0, count: 0, target: data.settings.incomePlan?.[src] ?? 0 };
    cur.amount += it.amount.amount ?? 0;
    cur.count++;
    bySource.set(src, cur);
  }

  return (
    <div>
      <PageHeader
        title="カレンダー連携"
        description="Google カレンダーの予定名から、勤務の収入や飲み会などの支出の予定を自動で作ります。"
        actions={g.connected ? <SyncButton /> : undefined}
      />

      <div className="bg-info-soft mb-4 flex gap-3 rounded-xl p-4 text-sm">
        <ShieldCheck className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          カレンダーは<strong>読み取りだけ</strong>で、予定を書き換える権限は使いません（カレンダー一覧・予定の閲覧のみ）。Google
          とのやりとりはこの端末のブラウザから直接行い、家計のデータは送りません。
        </p>
      </div>

      {/* ---- 接続 */}
      <Card>
        <CardHeader>
          <CardTitle>Google アカウントとの接続</CardTitle>
          <CardDescription>
            {g.connected
              ? sync.syncing
                ? "同期中…"
                : g.lastSyncAt
                  ? `接続中・最終同期 ${formatTimestampJa(g.lastSyncAt)}`
                  : "接続中・まだ同期していません"
              : "まだ接続していません"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {g.lastError && (
            <p className="bg-warning-soft text-warning flex gap-2 rounded-lg p-3 text-sm" role="alert">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {g.lastError}
            </p>
          )}
          {g.connected && sync.needsAuth && !g.lastError && (
            <p className="text-muted-foreground text-sm">ログインの期限（約1時間）が切れました。「今すぐ同期」を押すと、もう一度ログインして同期します。</p>
          )}
          {!g.connected && (
            <details className="rounded-lg border p-3 text-sm" open={!g.clientId}>
              <summary className="cursor-pointer font-medium">はじめての設定（無料・10分ほど）</summary>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed">
                <li>
                  パソコンで{" "}
                  <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer" className="text-primary inline-flex items-center gap-0.5 hover:underline">
                    Google Cloud コンソール
                    <ExternalLink className="size-3" aria-hidden />
                  </a>{" "}
                  を開き、新しいプロジェクトを作ります（名前は自由）。
                </li>
                <li>「API とサービス」→「ライブラリ」で <strong>Google Calendar API</strong> を有効にします。</li>
                <li>
                  「OAuth 同意画面」で、種類を「外部」、公開ステータスを「テスト」にし、テストユーザーに<strong>自分の Google アカウント</strong>を追加します。
                </li>
                <li>
                  「認証情報」→「認証情報を作成」→「OAuth クライアント ID」で、種類を「ウェブ アプリケーション」にし、「承認済みの JavaScript 生成元」に
                  <code className="bg-muted mx-1 rounded px-1 py-0.5 text-xs break-all">{origin || "このアプリのURL"}</code>
                  を追加して作成します。
                </li>
                <li>表示された「クライアント ID」を下に貼り付けて「接続する」を押します。</li>
              </ol>
              <p className="text-muted-foreground mt-2 text-xs">
                ログイン画面で「このアプリは Google で確認されていません」と出たら、「続行」を選んでください（自分で作ったアプリのため）。求める権限は
                「カレンダーの一覧を表示」「予定を表示」の2つだけです。
              </p>
            </details>
          )}
          {!g.connected ? (
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label="OAuth クライアント ID" htmlFor="g-client" hint="パスワードではないので、ここに保存して大丈夫です">
                <Input
                  id="g-client"
                  value={clientId}
                  onChange={(e) => setClientIdDraft(e.target.value)}
                  placeholder="123456789-xxxx.apps.googleusercontent.com"
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Button onClick={connect} disabled={sync.syncing || !clientId.trim()}>
                <LogIn aria-hidden />
                接続する
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="自動で同期する間隔（アプリを開いている間）" htmlFor="g-int">
                <Select value={String(g.syncIntervalMinutes)} onValueChange={(v) => updateSettings({ google: { ...g, syncIntervalMinutes: Number(v) } })}>
                  <SelectTrigger id="g-int" className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[5, 15, 30, 60].map((m) => (
                      <SelectItem key={m} value={String(m)}>
                        {m}分ごと
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Button variant="ghost" className="text-destructive" onClick={() => setConfirmDisconnect(true)}>
                <Link2Off aria-hidden />
                連携を解除
              </Button>
            </div>
          )}
          <p className="text-muted-foreground text-xs leading-relaxed">
            アプリを開いたとき・開いている間（{g.syncIntervalMinutes}分ごと）・「今すぐ同期」を押したときに同期します。Google
            のログインは約1時間で切れるため、それ以降は「同期する」を押してください。使う権限：{GOOGLE_SCOPES.map((s) => s.split("/").pop()).join("、")}
          </p>
        </CardContent>
      </Card>

      {/* ---- カレンダーの選択 */}
      {g.connected && g.calendars.length > 0 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>使うカレンダー</CardTitle>
            <CardDescription>選んだカレンダーの予定だけを読み込みます（複数選べます）。</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {g.calendars.map((c) => (
              <label key={c.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: c.color ?? "var(--muted-foreground)" }} aria-hidden />
                  <span className="truncate">{c.summary}</span>
                  {c.primary && <Badge variant="secondary">メイン</Badge>}
                </span>
                <Switch checked={c.selected} onCheckedChange={(v) => toggleCalendar(c.id, v)} aria-label={`${c.summary}を使う`} />
              </label>
            ))}
          </CardContent>
        </Card>
      )}

      {/* ---- 今月の見込み */}
      {g.connected && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <StatTile label="今月の予定から見込む収入" value={yen(monthIncome)} tone="positive" sub="給料日が今月のもの" />
          <StatTile label="今月の予定から見込む支出" value={yen(monthExpense)} sub="飲み会・デートなど" />
          <div className="bg-card rounded-xl border p-4 text-sm shadow-xs">
            <p className="text-muted-foreground text-xs font-medium">収入源ごと（今月・目標）</p>
            {bySource.size === 0 ? (
              <p className="text-muted-foreground mt-2 text-xs">今月の勤務の予定はまだありません</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {[...bySource.values()].map((s) => (
                  <li key={s.label} className="flex justify-between gap-2">
                    <span>
                      {s.label}
                      <span className="text-muted-foreground text-xs">（{s.count}回）</span>
                    </span>
                    <span className="num">
                      {yen(s.amount)}
                      {s.target > 0 && <span className="text-muted-foreground text-xs"> / {yen(s.target)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ---- ルール */}
      <SectionTitle
        aside={
          <Button size="sm" variant="outline" onClick={() => setEditing({ rule: null })}>
            <Plus aria-hidden />
            ルールを追加
          </Button>
        }
      >
        予定名のルール
      </SectionTitle>
      <p className="text-muted-foreground mb-2 text-xs leading-relaxed">
        上にあるルールほど優先されます。1つの予定に複数のルールが当たるときは、いちばん上のルールだけを使うので二重に数えません。ララコープ日野の月5万円は目標なので、勤務の予定や給与明細とは別に数えません。
      </p>
      <Card className="divide-y py-0">
        {rules.length === 0 && <p className="text-muted-foreground p-4 text-sm">ルールがありません。</p>}
        {rules.map((r, i) => (
          <div key={r.id} className={cn("flex items-center gap-2 px-3 py-2.5", !r.enabled && "opacity-60")} data-testid="calendar-rule">
            <div className="flex flex-col">
              <Button size="icon" variant="ghost" className="size-6" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`${r.name}の優先順位を上げる`}>
                <ArrowUp className="size-3.5" aria-hidden />
              </Button>
              <Button size="icon" variant="ghost" className="size-6" disabled={i === rules.length - 1} onClick={() => move(i, 1)} aria-label={`${r.name}の優先順位を下げる`}>
                <ArrowDown className="size-3.5" aria-hidden />
              </Button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground num text-xs">{i + 1}.</span>
                <span className="font-medium">{r.name}</span>
                <Badge variant={r.type === "income" ? "positive" : "secondary"}>
                  {r.type === "income" ? INCOME_SOURCE_LABELS[r.incomeSource ?? "other"] : EXPENSE_CATEGORY_LABELS[r.category ?? "other"]}
                </Badge>
                {missing(r) && (
                  <Badge variant="warning">
                    <TriangleAlert aria-hidden />
                    {r.amountMode === "hourly" ? "時給が未設定" : "金額が未設定"}
                  </Badge>
                )}
              </div>
              <p className="text-muted-foreground mt-0.5 text-xs">
                「{r.pattern}」を{r.match === "exact" ? "完全に一致" : "含む"}予定・{ruleAmountText(r)}
                {r.type === "income" && `・${paydayText(r.payday)}`}
                {g.connected && `・これから${ruleCount(r)}件`}
              </p>
            </div>
            <Switch checked={r.enabled} onCheckedChange={(v) => setCalendarRuleEnabled(r.id, v, today)} aria-label={`${r.name}を使う`} />
            <Button size="icon" variant="ghost" onClick={() => setEditing({ rule: r })} aria-label={`${r.name}を編集`}>
              <Pencil aria-hidden />
            </Button>
          </div>
        ))}
      </Card>

      {/* ---- 予定 */}
      {g.connected && (
        <>
          <SectionTitle>ルールに当たった予定（1週間前〜45日後）</SectionTitle>
          <Card className="divide-y py-0">
            {upcoming.length === 0 && <p className="text-muted-foreground p-4 text-sm">当てはまる予定はありません。</p>}
            {upcoming.map((it) => {
              const a = it.amount;
              return (
                <button
                  key={it.event.id}
                  type="button"
                  onClick={() => setOverriding(it)}
                  className={cn("hover:bg-accent/50 flex w-full items-center gap-3 px-3 py-2.5 text-left", it.excluded && "opacity-50")}
                  data-testid="calendar-item"
                >
                  <div className="w-14 shrink-0 text-center">
                    <div className="num text-sm font-medium">{`${Number(it.workDate.slice(5, 7))}/${Number(it.workDate.slice(8, 10))}`}</div>
                    <div className="text-muted-foreground text-[11px]">{weekdayJa(it.workDate)}曜</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm", it.excluded && "line-through")}>{it.event.summary}</p>
                    <p className="text-muted-foreground text-xs">
                      {eventTime(it.event)}・{it.rule.name}
                      {a.paidHours !== null && `・${Math.round(a.paidHours * 10) / 10}時間分`}
                      {it.rule.type === "income" && it.payDate !== it.workDate && `・${formatDateJa(it.payDate)}に入金`}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    {it.excluded ? (
                      <span className="text-muted-foreground text-xs">数えない</span>
                    ) : a.amount === null ? (
                      <Badge variant="warning">金額未設定</Badge>
                    ) : (
                      <span className={cn("num text-sm", it.rule.type === "income" && "text-positive")}>
                        {it.rule.type === "income" ? "+" : "−"}
                        {yen(a.amount)}
                      </span>
                    )}
                    {a.reason === "override" && <p className="text-muted-foreground text-[11px]">手で変更</p>}
                  </div>
                </button>
              );
            })}
          </Card>
          <p className="text-muted-foreground mt-2 text-xs">
            予定をタップすると、その回だけ金額を変えたり、数えないようにしたりできます。実際に受け取った額は
            <Link href="/reconcile/" className="text-primary mx-0.5 hover:underline">
              予定と実績の照合
            </Link>
            で確定してください。
          </p>

          {unmatched.length > 0 && (
            <>
              <SectionTitle
                aside={
                  <Button size="sm" variant="ghost" onClick={() => setShowUnmatched((v) => !v)}>
                    {showUnmatched ? "閉じる" : `表示（${unmatched.length}種類）`}
                  </Button>
                }
              >
                ルールに当たらない予定
              </SectionTitle>
              {showUnmatched && (
                <Card className="divide-y py-0">
                  {unmatched.slice(0, 30).map((u) => (
                    <div key={u.title} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{u.title}</span>
                      <span className="text-muted-foreground shrink-0 text-xs">{u.count}件</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing({ rule: null, preset: { name: u.title.slice(0, 20), pattern: u.title.trim(), match: "exact" } })}
                      >
                        <CalendarPlus aria-hidden />
                        ルールにする
                      </Button>
                    </div>
                  ))}
                </Card>
              )}
            </>
          )}
        </>
      )}

      {editing && <CalendarRuleDialog open rule={editing.rule} preset={editing.preset} onClose={() => setEditing(null)} />}
      {overriding && <OverrideDialog item={overriding} today={today} onClose={() => setOverriding(null)} />}
      <AlertDialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Google カレンダーとの連携を解除しますか？</AlertDialogTitle>
            <AlertDialogDescription>
              読み込んだ予定のコピーと、まだ確定していないカレンダーの予定を取り消します。確定済みの収入・支出の記録とルールは残ります。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>やめる</AlertDialogCancel>
            <AlertDialogAction onClick={disconnect}>解除する</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ruleAmountText(r: CalendarRule): string {
  if (r.amountMode === "fixed") return r.fixedAmount > 0 ? `1回${yen(r.fixedAmount)}` : "1回の金額が未設定";
  if (r.amountMode === "hourly") {
    const brk = r.unpaidBreakMinutes > 0 ? `（休憩${r.unpaidBreakMinutes}分を除く）` : "";
    return r.hourlyRate > 0 ? `時給${yen(r.hourlyRate)}${brk}` : "時給が未設定";
  }
  return "予定ごとに金額を入力";
}

/** 1回の予定だけ金額を変える・数えない */
function OverrideDialog({ item, today, onClose }: { item: CalendarItem; today: string; onClose: () => void }) {
  const cur = item.amount.reason === "override" ? item.amount.amount : null;
  const [amount, setAmount] = React.useState<number | null>(cur);
  const [excluded, setExcluded] = React.useState(item.excluded);
  const [error, setError] = React.useState<string | null>(null);
  const save = async (patch: { amount: number | null; excluded: boolean }) => {
    try {
      await setCalendarOverride(item.event.id, patch, today);
      toast.success("この予定の設定を変えました");
      onClose();
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : "保存できませんでした");
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.event.summary}</DialogTitle>
          <DialogDescription>
            {formatDateJa(item.workDate, true)}（{weekdayJa(item.workDate)}）{eventTime(item.event)}・ルール「{item.rule.name}」
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field
            label="この回の金額"
            htmlFor="ov-amount"
            hint={item.rule.amountMode === "manual" ? "入れた金額で予定を作ります" : `空にするとルールの金額（${ruleAmountText(item.rule)}）`}
          >
            <AmountInput id="ov-amount" value={amount} onChange={setAmount} />
          </Field>
          <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
            <span>
              この予定は数えない
              <span className="text-muted-foreground block text-xs">休んだ・中止になった・別の記録で数えている、など</span>
            </span>
            <Switch checked={excluded} onCheckedChange={setExcluded} aria-label="この予定は数えない" />
          </label>
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {cur !== null || item.excluded ? (
            <Button variant="ghost" onClick={() => save({ amount: null, excluded: false })}>
              ルールどおりに戻す
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={() => save({ amount, excluded })}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
