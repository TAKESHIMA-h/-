"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarClock, ChevronRight, Minus, Plane, Plus, Target, TrendingUp, Wallet } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { StatTile, Row } from "@/components/common/stat";
import { AdviceList } from "@/components/common/advice-list";
import { BackupBanner } from "@/components/common/backup-banner";
import { DailyBudgetCards } from "@/components/common/daily-budget-cards";
import { SavingsChart, buildSavingsSeries } from "@/components/charts/savings-chart";
import { TransactionList } from "@/components/views/transaction-list";
import { CalendarSyncStatus } from "@/components/google-sync";
import { buildAdvice } from "@/lib/calc/advice";
import { monthlyReport } from "@/lib/calc/report";
import { currentMonthExpected } from "@/lib/calc/projection";
import { goalPeriodLabel } from "@/lib/calc/snapshot";
import { addDays, formatDateJa, formatMonthJa, monthNumber, weekdayJa } from "@/lib/calc/dates";
import { manYen, pct, signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";

export function DashboardView() {
  const ctx = useReadyData();
  const advice = React.useMemo(() => (ctx ? buildAdvice(ctx.data, ctx.snapshot) : []), [ctx]);
  const report = React.useMemo(() => (ctx ? monthlyReport(ctx.data, ctx.snapshot.month, ctx.today) : null), [ctx]);
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const { settings } = data;
  const b = s.budget;
  const g = s.goal;
  const period = goalPeriodLabel(settings);
  const series = buildSavingsSeries(g, s.pace, currentMonthExpected(settings, data.transactions, today, s.pace.monthly));
  const pending = s.pending;
  const f = s.forecast;
  // これからの予定（2週間）：収入・支出とも
  const soon = data.transactions
    .filter((t) => t.deletedAt === null && t.status === "planned" && t.date > today && t.date <= addDays(today, 14))
    .sort((a, b2) => a.date.localeCompare(b2.date));
  const soonIncome = soon.filter((t) => t.type === "income").reduce((x, t) => x + t.amount, 0);
  const soonExpense = soon.filter((t) => t.type === "expense").reduce((x, t) => x + t.amount, 0);

  return (
    <div className="space-y-5">

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-muted-foreground text-sm">
            {formatDateJa(today, true)}（{weekdayJa(today)}）
          </p>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">ホーム</h1>
          <span className="bg-primary mt-2 block h-1 w-10" aria-hidden />
        </div>
        <div className="bg-solid text-solid-foreground flex items-center gap-2 px-3 py-1.5 text-sm">
          <Plane className="text-primary size-4" aria-hidden />
          <span className="opacity-80">ワーホリ出発まで</span>
          <span className="num text-primary text-lg font-bold" data-testid="days-to-departure">
            {s.daysToDeparture > 0 ? `${s.daysToDeparture.toLocaleString()}日` : "出発済み"}
          </span>
        </div>
      </div>

      {/* 今日いくら使えるか（ヒーロー）：食費・交際費の日次予算 */}
      <section aria-label="今日あと使える金額">
        <DailyBudgetCards daily={s.daily} />
      </section>

      {/* バックアップの案内は、今日の金額が最初の画面に収まるよう日次予算の下に出す */}
      <BackupBanner />
      <CalendarSyncStatus />

      {/* 今月のお金と記録ボタン */}
      <Card className="overflow-hidden py-0">
        <div className="grid gap-0 md:grid-cols-[1fr_1.3fr]">
          <div className="flex flex-col justify-center gap-2 p-4 sm:p-5">
            <Button asChild size="lg">
              <Link href="/add/">
                <Minus aria-hidden />
                支出を記録
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/add/?type=income">
                <Plus aria-hidden />
                収入を記録
              </Link>
            </Button>
          </div>
          <div className="bg-muted/50 border-t p-4 sm:p-5 md:border-t-0 md:border-l">
            <p className="text-muted-foreground mb-1 text-xs font-medium">
              今月（{monthNumber(s.month)}月）・月末まで{b.daysLeft}日
            </p>
            <div className="divide-y">
              <Row
                label="今月あと自由に使えるお金"
                value={<span data-testid="month-free">{yen(b.freeToSpend)}</span>}
                hint="生活予算から未払いの予定支出を確保した残り"
                tone={b.freeToSpend < 0 ? "warning" : "default"}
                strong
              />
              <Row label="今月の残り生活予算" value={yen(b.remainingLiving)} hint={`未払いの予定支出 ${yen(b.unpaidFixed)} を含む`} />
              <Row label="今月あと稼ぐ必要がある額" value={s.earnings.remaining > 0 ? yen(s.earnings.remaining) : "達成見込み"} tone={s.earnings.remaining > 0 ? "default" : "positive"} hint={`今月の貯金目標 ${yen(s.earnings.target)}`} />
            </div>
          </div>
        </div>
      </Card>

      {/* 5つの答え */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          testId="stat-savings"
          icon={<Wallet className="size-3.5" aria-hidden />}
          label="現在の貯金額"
          value={yen(s.assets.savings)}
          sub={`総資産 ${yen(s.assets.total)}`}
        />
        <StatTile
          testId="stat-goal"
          icon={<Target className="size-3.5" aria-hidden />}
          label={`${period}の追加貯金`}
          value={yen(g.status === "before" ? 0 : g.achievedToDate)}
          sub={g.status === "before" ? `${formatMonthJa(settings.goal.startMonth)}から集計` : `目標の${pct(g.rate)}（${manYen(settings.goal.amount)}）`}
          tone={g.achievedToDate < 0 ? "warning" : "default"}
        />
        <StatTile
          testId="stat-month-net"
          icon={<TrendingUp className="size-3.5" aria-hidden />}
          label="今月の貯金額"
          value={yen(b.summary.net)}
          sub={`収入 ${yen(b.summary.income)}／支出 ${yen(b.summary.expense)}`}
          tone={b.summary.net >= s.earnings.target && s.earnings.target > 0 ? "positive" : "default"}
        />
        <StatTile
          testId="stat-departure"
          icon={<CalendarClock className="size-3.5" aria-hidden />}
          label="渡航時点の予想貯金額"
          value={manYen(s.departureByForecast)}
          sub={`予定と収入目標から計算・今のペースなら${manYen(s.departure.byPace)}`}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        {/* 年間目標 */}
        <Card>
          <CardHeader>
            <CardTitle>{period}の貯金目標</CardTitle>
            <CardDescription>
              {g.status === "before"
                ? `${formatMonthJa(settings.goal.startMonth)}に開始。計画では毎月${yen(g.currentTarget)}`
                : g.status === "ended"
                  ? "目標期間は終了しました"
                  : `今月の目標 ${yen(g.currentTarget)}・残り${g.remainingMonthsInclCurrent}か月`}
            </CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/goals/">
                  詳細
                  <ChevronRight aria-hidden />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex items-baseline justify-between text-sm">
                <span className="num text-2xl font-semibold">{yen(Math.max(0, g.achievedToDate))}</span>
                <span className="text-muted-foreground num">/ {yen(settings.goal.amount)}</span>
              </div>
              <Progress className="mt-2" value={g.rate * 100} tone={g.rate >= 1 ? "positive" : "primary"} aria-label="年間貯金目標の達成率" />
              <div className="text-muted-foreground mt-1.5 flex justify-between text-xs">
                <span>達成率 {pct(Math.max(0, g.rate))}</span>
                <span>
                  期間の見込み{" "}
                  <span className="num text-foreground font-medium" data-testid="dashboard-forecast">
                    {manYen(f.total)}
                  </span>
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border px-2.5 py-1.5">
                  <span className="text-muted-foreground block">最低目標 {manYen(f.minGoal)} と比べて</span>
                  <span className={cn("num font-semibold", f.vsMin >= 0 ? "text-positive" : "text-warning")}>{signedYen(f.vsMin)}</span>
                </div>
                <div className="rounded-lg border px-2.5 py-1.5">
                  <span className="text-muted-foreground block">理想 {manYen(f.idealGoal)} と比べて</span>
                  <span className={cn("num font-semibold", f.vsIdeal >= 0 ? "text-positive" : "text-warning")}>{signedYen(f.vsIdeal)}</span>
                </div>
              </div>
            </div>
            <SavingsChart data={series} target={settings.goal.amount} height={200} />
          </CardContent>
        </Card>

        {/* アドバイス */}
        <Card>
          <CardHeader>
            <CardTitle>アドバイス</CardTitle>
            <CardDescription>登録データから自動で計算しています</CardDescription>
          </CardHeader>
          <CardContent>
            <AdviceList items={advice} limit={6} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* 予定日を過ぎた未確定の予定（確認待ち） */}
        {pending.length > 0 && (
          <Card id="past-unpaid" className="border-warning/50 scroll-mt-20">
            <CardHeader>
              <CardTitle className="text-warning">確認待ちの予定 {pending.length}件</CardTitle>
              <CardDescription>
                予定日を過ぎた収入・支出です。実際の金額で確定するか、受け取らなかった・支払わなかった場合は取り消してください。確定するまで実績（貯金額）には入りません。
              </CardDescription>
              <CardAction>
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/reconcile/">
                    照合
                    <ChevronRight aria-hidden />
                  </Link>
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <TransactionList items={pending.slice(0, 6)} compact />
              {pending.length > 6 && (
                <p className="text-muted-foreground mt-2 text-xs">
                  ほか{pending.length - 6}件は
                  <Link href="/reconcile/" className="link mx-0.5">
                    予定と実績の照合
                  </Link>
                  で確認できます。
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* これからの予定 */}
        <Card data-testid="upcoming-card">
          <CardHeader>
            <CardTitle>これからの予定（2週間）</CardTitle>
            <CardDescription>
              {soon.length
                ? `収入 ${yen(soonIncome)}・支出 ${yen(soonExpense)}。固定収支・サブスク・カレンダーから自動で登録しています。`
                : "2週間以内の予定はありません。"}
            </CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/recurring/">
                  固定収支
                  <ChevronRight aria-hidden />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          {soon.length > 0 && (
            <CardContent>
              <TransactionList items={soon.slice(0, 8)} compact />
            </CardContent>
          )}
        </Card>

        {/* 今月のレポート */}
        <Card>
          <CardHeader>
            <CardTitle>今月の振り返り</CardTitle>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/analysis/">
                  レポート
                  <ChevronRight aria-hidden />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm leading-relaxed">
              {report?.lines.slice(0, 4).map((l) => (
                <li key={l.key} className="flex gap-2">
                  <span
                    className={cn("mt-2 size-1.5 shrink-0", l.tone === "positive" ? "bg-positive" : l.tone === "warning" ? "bg-warning" : "bg-primary")}
                    aria-hidden
                  />
                  {l.text}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="outline">ローカル保存</Badge>
        データはこの端末のブラウザ（IndexedDB）にだけ保存され、外部には送信されません。
      </div>
    </div>
  );
}
