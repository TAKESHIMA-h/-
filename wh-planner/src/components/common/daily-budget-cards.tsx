"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Plus, ShoppingBasket, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { DAILY_BUDGET_LABELS, DAILY_BUDGET_SHORT_LABELS } from "@/lib/constants";
import { DAILY_BUDGET_KEYS, type DailyBudgetKey } from "@/lib/types";
import type { DailyBudgetStatus } from "@/lib/calc/daily-budget";
import { signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";

const ICONS: Record<DailyBudgetKey, typeof ShoppingBasket> = { food: ShoppingBasket, social: Users };
/** ＋記録 で最初に選んでおくカテゴリー */
const ADD_CATEGORY: Record<DailyBudgetKey, string> = { food: "food", social: "social" };

/** 食費・交際費の「今日あと使える金額」を並べたカード */
export function DailyBudgetCards({ daily, showAdd = true }: { daily: Record<DailyBudgetKey, DailyBudgetStatus>; showAdd?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {DAILY_BUDGET_KEYS.map((k) => (
        <DailyBudgetCard key={k} d={daily[k]} showAdd={showAdd} />
      ))}
    </div>
  );
}

function DailyBudgetCard({ d, showAdd }: { d: DailyBudgetStatus; showAdd: boolean }) {
  const k = d.key;
  const Icon = ICONS[k];
  const label = DAILY_BUDGET_LABELS[k];
  const short = DAILY_BUDGET_SHORT_LABELS[k];
  const over = d.todayRemaining < 0;
  const monthOver = d.monthRemaining < 0;
  const usedRatio = d.monthBudget > 0 ? d.monthSpent / d.monthBudget : d.monthSpent > 0 ? 1.01 : 0;
  const isLastDay = d.tomorrowBase === null;
  const tomorrow = d.todayRemaining + (d.tomorrowBase ?? 0);
  // 黄色の面の上では、色の薄い文字や緑・赤の文字は読みにくいので黒の濃淡だけを使う
  const sub = over ? "text-muted-foreground" : "text-primary-foreground/75";
  const strong = over ? "text-foreground" : "text-primary-foreground";

  return (
    <Card className="gap-0 overflow-hidden py-0" data-testid={`daily-${k}`}>
      {/* 予算内は黄色の面に黒い文字、使いすぎはオレンジの面 */}
      <div className={cn("p-4 sm:p-5", over ? "bg-warning-soft" : "bg-primary text-primary-foreground")}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Icon className="size-4" aria-hidden />
            {label}
          </h2>
          {showAdd && (
            <Button asChild size="sm" variant="outline" className="bg-card text-foreground h-7 px-2.5 text-xs">
              <Link href={`/add/?category=${ADD_CATEGORY[k]}`} aria-label={`${label}を記録`}>
                <Plus aria-hidden />
                記録
              </Link>
            </Button>
          )}
        </div>
        <p className={cn("mt-3 text-xs font-medium", sub)}>今日あと使える金額</p>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p className={cn("num text-4xl font-bold tracking-tight sm:text-[2.5rem]", over && "text-warning")} data-testid={`daily-${k}-remaining`}>
            {yen(d.todayRemaining)}
          </p>
          <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", over && "text-warning")}>
            {over ? <AlertTriangle className="size-3.5" aria-hidden /> : <CheckCircle2 className="size-3.5" aria-hidden />}
            {over ? `${yen(-d.todayRemaining)}使いすぎ` : d.todaySpent > 0 ? "予算内" : "まだ使っていません"}
          </span>
        </div>
        <p className={cn("mt-1 text-xs", sub)}>
          {k === "food" ? (
            <>
              基本予算 <span className={cn("num", strong)}>{yen(d.base)}</span>・前日までの繰越{" "}
              <span className={cn("num font-semibold", over ? (d.carryIn < 0 ? "text-warning" : d.carryIn > 0 ? "text-positive" : "text-foreground") : strong)}>
                {signedYen(d.carryIn)}
              </span>
            </>
          ) : (
            <>
              今月の残り予算{" "}
              <span className={cn("num font-semibold", over ? (monthOver ? "text-destructive" : "text-foreground") : strong)}>{yen(d.monthRemaining)}</span>・今日の基本予算{" "}
              <span className={cn("num", strong)}>{yen(d.base)}</span>
            </>
          )}
        </p>
      </div>

      <dl className="divide-y px-4 text-sm sm:px-5">
        <Line label="今日使える金額" hint={`基本予算${yen(d.base)}＋繰越${signedYen(d.carryIn)}`} value={yen(d.available)} testId={`daily-${k}-available`} />
        <Line label="今日使った金額" value={yen(d.todaySpent)} testId={`daily-${k}-spent`} />
        <Line
          label="前日までの繰越額"
          value={signedYen(d.carryIn)}
          tone={d.carryIn < 0 ? "text-warning" : d.carryIn > 0 ? "text-positive" : undefined}
          testId={`daily-${k}-carry`}
        />
        <Line label={`今月使った${short}`} value={yen(d.monthSpent)} testId={`daily-${k}-month-spent`} />
        <Line
          label={`今月の残り${short}`}
          hint={`予算 ${yen(d.monthBudget)}`}
          value={yen(d.monthRemaining)}
          tone={monthOver ? "text-destructive font-semibold" : undefined}
          testId={`daily-${k}-month-remaining`}
        />
      </dl>
      <div className="px-4 pb-4 sm:px-5">
        <Progress
          value={usedRatio * 100}
          tone={usedRatio > 1 ? "destructive" : usedRatio >= 0.9 ? "warning" : "primary"}
          aria-label={`今月の${short}の使用率`}
        />
        <p className="text-muted-foreground mt-1.5 text-[11px] leading-relaxed">
          {over
            ? isLastDay
              ? "今日は月末です。超えた分は翌月の予算に持ち越さず、今月の貯金額がその分少なくなります。"
              : `超えた分は明日の予算から差し引かれます（明日使える金額 ${yen(tomorrow)}）。`
            : isLastDay
              ? "明日（1日）に繰越はリセットされます。余った分は今月の貯金額に含まれます。"
              : `使わなかった分は明日に繰り越されます（明日使える金額 ${yen(tomorrow)}）。`}
        </p>
      </div>
    </Card>
  );
}

function Line({ label, hint, value, tone, testId }: { label: string; hint?: string; value: string; tone?: string; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="min-w-0">
        <span className="text-muted-foreground">{label}</span>
        {hint && <span className="text-muted-foreground block text-[11px]">{hint}</span>}
      </dt>
      <dd className={cn("num shrink-0 font-medium", tone)} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
