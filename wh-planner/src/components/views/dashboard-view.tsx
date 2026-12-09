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
import { SavingsChart, buildSavingsSeries } from "@/components/charts/savings-chart";
import { TransactionList } from "@/components/views/transaction-list";
import { buildAdvice } from "@/lib/calc/advice";
import { monthlyReport } from "@/lib/calc/report";
import { currentMonthExpected } from "@/lib/calc/projection";
import { goalPeriodLabel } from "@/lib/calc/snapshot";
import { formatDateJa, formatMonthJa, monthNumber, weekdayJa } from "@/lib/calc/dates";
import { manYen, pct, yen } from "@/lib/format";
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
  const unpaid = b.unpaidFixedItems;
  const pastUnpaid = s.pastUnpaid;
  const overToday = b.todayRemaining < 0;

  return (
    <div className="space-y-5">
      <BackupBanner />

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-muted-foreground text-sm">
            {formatDateJa(today, true)}（{weekdayJa(today)}）
          </p>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">ホーム</h1>
        </div>
        <div className="flex items-center gap-1.5 text-sm">
          <Plane className="text-primary size-4" aria-hidden />
          <span className="text-muted-foreground">ワーホリ出発まで</span>
          <span className="num text-lg font-semibold" data-testid="days-to-departure">
            {s.daysToDeparture > 0 ? `${s.daysToDeparture.toLocaleString()}日` : "出発済み"}
          </span>
        </div>
      </div>

      {/* 今日いくら使えるか（ヒーロー） */}
      <Card className="overflow-hidden py-0">
        <div className="grid gap-0 md:grid-cols-[1.2fr_1fr]">
          <div className="p-5">
            <p className="text-muted-foreground text-sm font-medium">今日あと使っても大丈夫な金額</p>
            <p className={cn("num mt-1 text-5xl font-bold tracking-tight", overToday ? "text-warning" : "text-foreground")} data-testid="today-remaining">
              {yen(b.todayRemaining)}
            </p>
            <p className="text-muted-foreground mt-2 text-sm">
              1日の目安 <span className="num text-foreground font-medium">{yen(b.dailyAllowance)}</span>
              ・今日の支出 <span className="num text-foreground font-medium">{yen(b.todayVariableSpent)}</span>
              ・月末まで{b.daysLeft}日
            </p>
            {overToday && <p className="text-warning mt-1 text-xs">今日の目安を{yen(-b.todayRemaining)}超えています。明日以降の目安が少し下がります。</p>}
            <div className="mt-4 flex gap-2">
              <Button asChild size="lg" className="flex-1 sm:flex-none">
                <Link href="/add/">
                  <Minus aria-hidden />
                  支出を記録
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="flex-1 sm:flex-none">
                <Link href="/add/?type=income">
                  <Plus aria-hidden />
                  収入を記録
                </Link>
              </Button>
            </div>
          </div>
          <div className="bg-muted/50 border-t p-5 md:border-t-0 md:border-l">
            <p className="text-muted-foreground mb-1 text-xs font-medium">今月（{monthNumber(s.month)}月）</p>
            <div className="divide-y">
              <Row label="今月あと使える（自由に使えるお金）" value={yen(b.freeToSpend)} tone={b.freeToSpend < 0 ? "warning" : "default"} strong />
              <Row label="今月の残り生活予算" value={yen(b.remainingLiving)} hint={`未払いの固定費 ${yen(b.unpaidFixed)} を含む`} />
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
          value={manYen(s.departure.byPace)}
          sub={s.pace.basis === "actual" ? `直近${s.pace.monthsUsed.length}か月の平均（月${yen(s.pace.monthly)}）で計算` : `計画（月${yen(s.pace.monthly)}）で計算`}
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
                  期間末の見込み <span className="num text-foreground font-medium">{manYen(s.goalEndProjection)}</span>
                </span>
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
        {/* 前の月以前の未確定の固定費（月をまたいだもの） */}
        {pastUnpaid.length > 0 && (
          <Card id="past-unpaid" className="border-warning/50 scroll-mt-20">
            <CardHeader>
              <CardTitle className="text-warning">前の月の未確定の固定費</CardTitle>
              <CardDescription>
                支払った場合はタップして実際の金額で確定、支払わなかった場合は取り消してください。確定するまでその月の支出に含まれません。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TransactionList items={pastUnpaid} compact />
            </CardContent>
          </Card>
        )}

        {/* 未払いの固定費 */}
        <Card>
          <CardHeader>
            <CardTitle>今月の未払い固定費</CardTitle>
            <CardDescription>
              {unpaid.length ? `${unpaid.length}件・合計${yen(b.unpaidFixed)}を予算から確保しています。タップして支払済みにできます。` : "今月の固定費はすべて確定済みです。"}
            </CardDescription>
          </CardHeader>
          {unpaid.length > 0 && (
            <CardContent>
              <TransactionList items={unpaid} compact />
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
                    className={cn("mt-2 size-1.5 shrink-0 rounded-full", l.tone === "positive" ? "bg-positive" : l.tone === "warning" ? "bg-warning" : "bg-primary/50")}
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
