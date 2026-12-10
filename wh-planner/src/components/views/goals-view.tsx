"use client";

import * as React from "react";
import { toast } from "sonner";
import { Lock, LockOpen } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile, Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { MonthPicker } from "@/components/common/month-picker";
import { SavingsChart, buildSavingsSeries } from "@/components/charts/savings-chart";
import { ForecastCard, ForecastTable, IncomePlanSettings, PlanCard } from "@/components/views/forecast-section";
import { currentMonthExpected } from "@/lib/calc/projection";
import { goalPeriodLabel } from "@/lib/calc/snapshot";
import { diffMonths, formatDateJa, formatMonthJa, isValidISODate, monthNumber } from "@/lib/calc/dates";
import { manYen, pct, signedYen, yen } from "@/lib/format";
import { setMonthlyTargetOverride, updateSettings } from "@/lib/db/repo";
import { cn } from "@/lib/utils";

export function GoalsView() {
  const ctx = useReadyData();
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const { settings } = data;
  const g = s.goal;
  const period = goalPeriodLabel(settings);
  const series = buildSavingsSeries(g, s.pace, currentMonthExpected(settings, data.transactions, today, s.pace.monthly));
  const pre = settings.preDepartureTotalGoal;

  return (
    <div>
      <PageHeader title="貯金目標" description="目標額・期限・月ごとの目標は自由に変更できます。未達・超過の月があると、残りの月の必要額を自動で再計算します。" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={`${period}の追加貯金`} value={yen(g.status === "before" ? 0 : g.achievedToDate)} sub={`目標 ${yen(settings.goal.amount)}`} />
        <StatTile label="達成率" value={pct(Math.max(0, g.rate))} sub={g.status === "before" ? `${formatMonthJa(settings.goal.startMonth)}開始` : `残り ${yen(Math.max(0, settings.goal.amount - g.achievedToDate))}`} tone={g.rate >= 1 ? "positive" : "default"} />
        <StatTile label="今月の貯金目標" value={yen(g.currentTarget)} sub={g.status === "active" ? `当初計画 ${yen(g.plan[g.currentMonth] ?? 0)}` : "目標期間外の月"} />
        <StatTile
          label="期間の貯金見込み"
          value={manYen(s.forecast.total)}
          sub={`予定と収入目標から・今のペースなら${manYen(s.goalEndProjection)}`}
          tone={s.forecast.total >= settings.goal.amount ? "positive" : "warning"}
          testId="goal-forecast"
        />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <ForecastCard />
        <PlanCard />
      </div>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>累計貯金の推移</CardTitle>
          <CardDescription>実績は「収入 − 支出」の累計です（口座間の移動は含みません）。</CardDescription>
        </CardHeader>
        <CardContent>
          <Progress value={g.rate * 100} tone={g.rate >= 1 ? "positive" : "primary"} aria-label="達成率" />
          <div className="mt-4">
            <SavingsChart data={series} target={settings.goal.amount} />
          </div>
        </CardContent>
      </Card>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>渡航時点の見込み</CardTitle>
            <CardDescription>
              {formatDateJa(settings.departureDate, true)}出発・あと{Math.max(0, s.daysToDeparture)}日
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            <Row label="現在の総資産" value={yen(s.assets.total)} />
            <Row label="予定と収入目標から見込んだ場合" value={yen(s.departureByForecast)} strong />
            <Row label={s.pace.basis === "actual" ? `今のペース（月${yen(s.pace.monthly)}）の場合` : `計画（月${yen(s.pace.monthly)}）の場合`} value={yen(s.departure.byPace)} />
            <Row label="毎月の目標どおりに貯めた場合" value={yen(s.departure.byPlan)} />
            {pre ? (
              <Row label={`渡航前の総貯金目標（${yen(pre)}）との差`} value={signedYen(s.departure.byPace - pre)} tone={s.departure.byPace >= pre ? "positive" : "warning"} />
            ) : (
              <Row label="渡航前の総貯金目標" value="未設定" tone="muted" />
            )}
            <Row label="帰国後の就活資金（確保したい額）" value={yen(settings.postReturnFund)} hint="ワーホリシミュレーションで、帰国時に残せるか確認できます" />
          </CardContent>
        </Card>
        <GoalSettings key={settings.updatedAt} />
      </div>

      <SectionTitle>月ごとの貯金見込み</SectionTitle>
      <ForecastTable />

      <SectionTitle>月ごとの目標と実績</SectionTitle>
      <Card className="py-2">
        <CardContent className="px-2 sm:px-4">
          <p className="text-muted-foreground px-2 pt-2 pb-3 text-xs leading-relaxed">
            鍵のアイコンで、その月の目標を固定できます（例：試験のある月は少なめに）。固定していない月で残りを均等に分けます。
          </p>
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>月</TableHead>
                <TableHead className="text-right">当初計画</TableHead>
                <TableHead className="text-right">必要額</TableHead>
                <TableHead className="text-right">実績</TableHead>
                <TableHead className="text-right">差</TableHead>
                <TableHead className="text-center">固定</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {g.months.map((m) => (
                <MonthRow
                  key={m + (settings.monthlyTargetOverrides[m] ?? "")}
                  month={m}
                  plan={g.plan[m]}
                  required={g.required[m]}
                  actual={g.actualByMonth[m]}
                  current={m === g.currentMonth}
                  past={m < g.currentMonth}
                  override={settings.monthlyTargetOverrides[m]}
                />
              ))}
            </TableBody>
          </Table>
          {g.status === "active" && (
            <p className="text-muted-foreground px-2 pt-3 text-xs">
              先月までの実績は計画より<span className={cn("font-medium", g.diffVsPlanCompleted >= 0 ? "text-positive" : "text-warning")}>{signedYen(g.diffVsPlanCompleted)}</span>
              。残り{g.remainingMonthsInclCurrent}か月の平均必要額は<span className="text-foreground font-medium">{yen(g.avgRequiredInclCurrent)}</span>です。
            </p>
          )}
        </CardContent>
      </Card>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <IncomePlanSettings key={settings.updatedAt} />
      </div>
    </div>
  );
}

function MonthRow({
  month,
  plan,
  required,
  actual,
  current,
  past,
  override,
}: {
  month: string;
  plan: number;
  required?: number;
  actual?: number;
  current: boolean;
  past: boolean;
  override?: number;
}) {
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState<number | null>(override ?? required ?? plan);
  const target = required ?? plan;
  const diff = actual !== undefined ? actual - target : null;
  return (
    <TableRow className={current ? "bg-info-soft" : undefined}>
      <TableCell>
        {monthNumber(month)}月{current && <Badge variant="secondary" className="ml-1.5">今月</Badge>}
      </TableCell>
      <TableCell className="text-muted-foreground text-right">{yen(plan)}</TableCell>
      <TableCell className="text-right font-medium">
        {editing ? (
          <AmountInput
            aria-label={`${monthNumber(month)}月の目標`}
            value={value}
            onChange={setValue}
            className="ml-auto w-28"
            autoFocus
            onKeyDown={async (e) => {
              if (e.key === "Enter") {
                await setMonthlyTargetOverride(month, value ?? 0);
                setEditing(false);
              }
              if (e.key === "Escape") setEditing(false);
            }}
            onBlur={async () => {
              await setMonthlyTargetOverride(month, value ?? 0);
              setEditing(false);
              toast.success(`${monthNumber(month)}月の目標を固定しました`);
            }}
          />
        ) : past ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          yen(target)
        )}
      </TableCell>
      <TableCell className="text-right">{actual !== undefined ? yen(actual) : "—"}</TableCell>
      <TableCell className={cn("text-right", diff === null ? "" : diff >= 0 ? "text-positive" : current ? "text-muted-foreground" : "text-warning")}>
        {diff === null ? "—" : signedYen(diff)}
      </TableCell>
      <TableCell className="text-center">
        {past ? null : override !== undefined ? (
          <Button variant="ghost" size="icon-sm" aria-label={`${monthNumber(month)}月の固定を解除`} onClick={() => setMonthlyTargetOverride(month, null)}>
            <Lock className="text-primary" aria-hidden />
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" aria-label={`${monthNumber(month)}月の目標を固定`} onClick={() => setEditing(true)}>
            <LockOpen className="text-muted-foreground" aria-hidden />
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

function GoalSettings() {
  const ctx = useReadyData()!;
  const { settings } = ctx.data;
  const [amount, setAmount] = React.useState<number | null>(settings.goal.amount);
  const [start, setStart] = React.useState(settings.goal.startMonth);
  const [end, setEnd] = React.useState(settings.goal.endMonth);
  const [dep, setDep] = React.useState(settings.departureDate);
  const [post, setPost] = React.useState<number | null>(settings.postReturnFund);
  const [pre, setPre] = React.useState<number | null>(settings.preDepartureTotalGoal);
  const y = Number(ctx.today.slice(0, 4));

  const save = async () => {
    if (!amount || amount <= 0) return toast.error("目標額を入力してください");
    if (diffMonths(start, end) < 0) return toast.error("終了月は開始月以降にしてください");
    if (!isValidISODate(dep)) return toast.error("出発予定日を入力してください");
    await updateSettings({
      goal: { ...settings.goal, amount, startMonth: start, endMonth: end, idealAmount: Math.max(settings.goal.idealAmount ?? amount, amount) },
      departureDate: dep,
      postReturnFund: post ?? 0,
      preDepartureTotalGoal: pre && pre > 0 ? pre : null,
    });
    toast.success("目標を保存しました");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>目標の設定</CardTitle>
        <CardDescription>変更するとすべての計算に反映されます</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Field label="追加貯金の目標額（最低目標）" htmlFor="g-amount">
          <AmountInput id="g-amount" value={amount} onChange={setAmount} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="期間（開始）" htmlFor="g-start">
            <MonthPicker id="g-start" value={start} onChange={setStart} fromYear={y - 1} toYear={y + 3} />
          </Field>
          <Field label="期間（終了）" htmlFor="g-end">
            <MonthPicker id="g-end" value={end} onChange={setEnd} fromYear={y - 1} toYear={y + 3} />
          </Field>
        </div>
        <Field label="ワーホリ出発予定日" htmlFor="g-dep">
          <Input id="g-dep" type="date" value={dep} onChange={(e) => setDep(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="帰国後の就活資金" htmlFor="g-post">
            <AmountInput id="g-post" value={post} onChange={setPost} />
          </Field>
          <Field label="渡航前の総貯金目標" htmlFor="g-pre">
            <AmountInput id="g-pre" value={pre} onChange={setPre} placeholder="未設定" />
          </Field>
        </div>
        <div className="flex justify-end">
          <Button onClick={save}>保存</Button>
        </div>
      </CardContent>
    </Card>
  );
}
