"use client";

/** 貯金見込み（予定・収入目標から自動計算）と、収入目標の設定 */
import * as React from "react";
import { toast } from "sonner";
import { useReadyData } from "@/components/app-data";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { DAILY_BUDGET_LABELS, EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { INCOME_SOURCES, type IncomeSource } from "@/lib/types";
import { planSummary, type MonthForecast } from "@/lib/calc/forecast";
import { goalPeriodLabel } from "@/lib/calc/snapshot";
import { monthNumber, yearOf } from "@/lib/calc/dates";
import { saveIncomePlan, ValidationError } from "@/lib/db/repo";
import { signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";

/** 目標期間の貯金見込み：最低目標・理想の目標との比較 */
export function ForecastCard() {
  const { data, snapshot } = useReadyData()!;
  const f = snapshot.forecast;
  const period = goalPeriodLabel(data.settings);
  const scheduledMonths = f.months.filter((m) => m.kind !== "past");
  const usesTarget = scheduledMonths.some((m) => INCOME_SOURCES.some((s) => m.bySource[s].basis === "target"));
  return (
    <Card data-testid="forecast-card">
      <CardHeader>
        <CardTitle>{period}の貯金見込み</CardTitle>
        <CardDescription>過ぎた月は実績、今月以降は予定（固定収支・サブスク・カレンダー）と収入目標・予算から自動で計算します。</CardDescription>
      </CardHeader>
      <CardContent>
        <p className={cn("num text-3xl font-semibold tracking-tight", f.vsMin >= 0 ? "text-positive" : "text-warning")}>{yen(f.total)}</p>
        <div className="mt-3 divide-y">
          <Row label={`最低目標（${yen(f.minGoal)}）との差`} value={signedYen(f.vsMin)} tone={f.vsMin >= 0 ? "positive" : "warning"} strong />
          {f.idealGoal > f.minGoal && <Row label={`理想の目標（${yen(f.idealGoal)}）との差`} value={signedYen(f.vsIdeal)} tone={f.vsIdeal >= 0 ? "positive" : "warning"} />}
          <Row label="月平均の見込み" value={yen(f.monthlyAverage)} />
          <Row label="確定した実績（今月の途中まで）" value={yen(f.actualToDate)} />
        </div>
        <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
          {usesTarget && "勤務の予定がまだない月は収入目標で見込んでいます。"}税金・社会保険料・不定期の支出は、記録や予定として入れない限り含みません。
        </p>
      </CardContent>
    </Card>
  );
}

/** 計画上の月の収支（例：186,000 − 99,500 = 86,500） */
export function PlanCard() {
  const { data } = useReadyData()!;
  const p = planSummary(data.settings, { category: EXPENSE_CATEGORY_LABELS, daily: DAILY_BUDGET_LABELS });
  return (
    <Card>
      <CardHeader>
        <CardTitle>毎月の計画</CardTitle>
        <CardDescription>収入目標と予算から計算した、1か月の収支の目安です。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-muted-foreground mb-1 text-xs font-medium">収入（目標）</p>
          <div className="divide-y">
            {INCOME_SOURCES.filter((s) => p.incomeBySource[s] > 0).map((s) => (
              <Row key={s} label={INCOME_SOURCE_LABELS[s]} value={yen(p.incomeBySource[s])} />
            ))}
            <Row label="収入の合計" value={yen(p.income)} strong />
          </div>
        </div>
        <div>
          <p className="text-muted-foreground mb-1 text-xs font-medium">支出（予算）</p>
          <div className="divide-y">
            {p.expenseLines.map((l) => (
              <Row key={l.label} label={l.label} value={yen(l.amount)} />
            ))}
            <Row label="支出の合計" value={yen(p.expense)} strong />
          </div>
        </div>
        <div className="bg-muted/50 rounded-lg px-3 sm:col-span-2">
          <Row label="毎月の貯金（計画）" value={yen(p.savings)} strong tone={p.savings >= 0 ? "positive" : "warning"} />
          <Row label="年間（×12か月）" value={yen(p.annual)} strong />
        </div>
      </CardContent>
    </Card>
  );
}

const BASIS_LABEL: Record<string, string> = { actual: "実績", schedule: "予定", target: "目標" };

function basisOf(m: MonthForecast): string[] {
  const set = new Set<string>();
  for (const s of INCOME_SOURCES) {
    const b = m.bySource[s].basis;
    if (b !== "none" && m.bySource[s].amount !== 0) set.add(b);
  }
  return ["actual", "schedule", "target"].filter((b) => set.has(b));
}

/** 月ごとの貯金見込み */
export function ForecastTable() {
  const { snapshot } = useReadyData()!;
  const f = snapshot.forecast;
  const [open, setOpen] = React.useState<string | null>(null);
  if (f.months.length === 0) return null;
  return (
    <Card className="py-2">
      <CardContent className="px-2 sm:px-4">
        <p className="text-muted-foreground px-2 pt-2 pb-3 text-xs leading-relaxed">
          月をタップすると収入源ごとの内訳を表示します。「実績」は確定した記録、「予定」は自動で登録した予定、「目標」は予定がない分を収入目標で見込んだものです。
        </p>
        <Table className="num" data-testid="forecast-table">
          <TableHeader>
            <TableRow>
              <TableHead>月</TableHead>
              <TableHead className="text-right">収入</TableHead>
              <TableHead className="text-right">支出</TableHead>
              <TableHead className="text-right">貯金見込み</TableHead>
              <TableHead className="hidden text-right sm:table-cell">確定した実績</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {f.months.map((m) => (
              <React.Fragment key={m.month}>
                <TableRow
                  className={cn("cursor-pointer", m.kind === "current" && "bg-info-soft")}
                  onClick={() => setOpen(open === m.month ? null : m.month)}
                  aria-expanded={open === m.month}
                >
                  <TableCell>
                    <span className="whitespace-nowrap">
                      {monthNumber(m.month) === 1 || m === f.months[0] ? `${yearOf(m.month)}/` : ""}
                      {monthNumber(m.month)}月
                    </span>
                    {m.kind === "current" && (
                      <Badge variant="secondary" className="ml-1.5">
                        今月
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {yen(m.income)}
                    <span className="text-muted-foreground block text-[10px]">{basisOf(m).map((b) => BASIS_LABEL[b]).join("・")}</span>
                  </TableCell>
                  <TableCell className="text-right">{yen(m.expense)}</TableCell>
                  <TableCell className={cn("text-right font-medium", m.net >= 0 ? "text-positive" : "text-warning")}>{signedYen(m.net)}</TableCell>
                  <TableCell className="text-muted-foreground hidden text-right sm:table-cell">{m.kind === "future" ? "—" : signedYen(m.actualNet)}</TableCell>
                </TableRow>
                {open === m.month && (
                  <TableRow className="bg-muted/30 hover:bg-muted/30">
                    <TableCell colSpan={5} className="text-xs">
                      <div className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
                        {INCOME_SOURCES.filter((s) => m.bySource[s].amount !== 0 || m.bySource[s].target > 0).map((s) => {
                          const x = m.bySource[s];
                          return (
                            <div key={s} className="flex justify-between gap-2">
                              <span>
                                {INCOME_SOURCE_LABELS[s]}
                                <span className="text-muted-foreground">（{x.basis === "none" ? "なし" : BASIS_LABEL[x.basis]}）</span>
                              </span>
                              <span>
                                {yen(x.amount)}
                                {x.target > 0 && <span className="text-muted-foreground"> / 目標{yen(x.target)}</span>}
                              </span>
                            </div>
                          );
                        })}
                        <div className="flex justify-between gap-2">
                          <span>生活費（予算と使った額の大きいほう）</span>
                          <span>{yen(m.living)}</span>
                        </div>
                        {m.outsideLiving > 0 && (
                          <div className="flex justify-between gap-2">
                            <span>生活予算の対象外</span>
                            <span>{yen(m.outsideLiving)}</span>
                          </div>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

const SOURCE_HINT: Partial<Record<IncomeSource, string>> = {
  allowance: "毎月の予定は固定収支の「仕送り」から作ります",
  lalacoop: "目標です。勤務の予定や給与明細と二重には数えません",
  uber_eats: "必要経費を引いた手取り（純利益）",
  fishing_port: "例：1回9,600円 × 2回 = 19,200円",
};

/** 収入目標の設定 */
export function IncomePlanSettings() {
  const { data } = useReadyData()!;
  const { settings } = data;
  const [plan, setPlan] = React.useState<Record<IncomeSource, number>>({ ...settings.incomePlan });
  const [fallback, setFallback] = React.useState<Record<IncomeSource, boolean>>({ ...settings.incomePlanFallback });
  const [ideal, setIdeal] = React.useState<number | null>(settings.goal.idealAmount ?? null);
  const total = INCOME_SOURCES.reduce((s, k) => s + (plan[k] ?? 0), 0);
  const save = async () => {
    try {
      await saveIncomePlan(plan, fallback, ideal);
      toast.success("収入目標を保存しました");
    } catch (e) {
      toast.error(e instanceof ValidationError ? e.message : "保存できませんでした");
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>収入目標と見込み方</CardTitle>
        <CardDescription>月ごとの収入の目標です。「予定がない月は目標で見込む」をオンにすると、勤務の予定がまだ入っていない月を目標額で見込みます。</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {INCOME_SOURCES.map((s) => (
          <div key={s} className="grid grid-cols-[1fr_auto] items-end gap-3">
            <Field label={INCOME_SOURCE_LABELS[s]} htmlFor={`ip-${s}`} hint={SOURCE_HINT[s]}>
              <AmountInput id={`ip-${s}`} value={plan[s] || null} onChange={(v) => setPlan({ ...plan, [s]: v ?? 0 })} placeholder="0" />
            </Field>
            <label className="text-muted-foreground mb-1 flex flex-col items-center gap-1 text-[10px] leading-tight">
              <Switch checked={!!fallback[s]} onCheckedChange={(v) => setFallback({ ...fallback, [s]: v })} aria-label={`${INCOME_SOURCE_LABELS[s]}：予定がない月は目標で見込む`} />
              目標で見込む
            </label>
          </div>
        ))}
        <Row label="収入目標の合計（月）" value={yen(total)} strong />
        <Field label="理想の貯金目標（任意）" htmlFor="ip-ideal" hint={`最低目標は ${yen(settings.goal.amount)}（目標の設定で変更）`}>
          <AmountInput id="ip-ideal" value={ideal} onChange={setIdeal} placeholder="未設定" />
        </Field>
        <div className="flex justify-end">
          <Button onClick={save}>保存</Button>
        </div>
      </CardContent>
    </Card>
  );
}
