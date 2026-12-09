"use client";

import * as React from "react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile } from "@/components/common/stat";
import { MeterList } from "@/components/charts/meter-list";
import { IncomeCompositionBar } from "@/components/charts/segmented-bar";
import { IncomeStackChart, type IncomeRow } from "@/components/charts/income-stack-chart";
import { monthlyReport } from "@/lib/calc/report";
import { effectiveHourly, summarizeMonth, type MonthSummary } from "@/lib/calc/ledger";
import { addMonths, formatMonthJa, makeMonth, monthNumber, monthOf, monthRange, yearOf } from "@/lib/calc/dates";
import { EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS, WORK_SOURCES } from "@/lib/constants";
import { EXPENSE_CATEGORIES, INCOME_SOURCES, type IncomeSource } from "@/lib/types";
import { signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";

function mergeSummaries(list: MonthSummary[]) {
  const sumRec = <K extends string>(get: (s: MonthSummary) => Record<K, number>) => {
    const out = {} as Record<K, number>;
    for (const s of list) for (const [k, v] of Object.entries(get(s)) as [K, number][]) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  return {
    income: list.reduce((a, s) => a + s.income, 0),
    expense: list.reduce((a, s) => a + s.expense, 0),
    net: list.reduce((a, s) => a + s.net, 0),
    livingExpense: list.reduce((a, s) => a + s.livingExpense, 0),
    incomeBySource: sumRec((s) => s.incomeBySource),
    hoursBySource: sumRec((s) => s.hoursBySource),
    incomeWithHoursBySource: sumRec((s) => s.incomeWithHoursBySource),
    businessExpenseBySource: sumRec((s) => s.businessExpenseBySource),
    expenseByCategory: sumRec((s) => s.expenseByCategory),
  };
}

type Agg = ReturnType<typeof mergeSummaries>;

function SourceTable({ agg }: { agg: Agg }) {
  const rows = INCOME_SOURCES.filter((s) => agg.incomeBySource[s] > 0);
  if (!rows.length) return <p className="text-muted-foreground text-sm">収入の記録がありません。</p>;
  return (
    <Table className="num">
      <TableHeader>
        <TableRow>
          <TableHead>収入源</TableHead>
          <TableHead className="text-right">収入</TableHead>
          <TableHead className="text-right">必要経費</TableHead>
          <TableHead className="text-right">勤務時間</TableHead>
          <TableHead className="text-right">実質時給</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => {
          const h = effectiveHourly(agg.incomeWithHoursBySource[s], agg.hoursBySource[s], agg.businessExpenseBySource[s], agg.incomeBySource[s]);
          return (
            <TableRow key={s}>
              <TableCell>{INCOME_SOURCE_LABELS[s]}</TableCell>
              <TableCell className="text-right">{yen(agg.incomeBySource[s])}</TableCell>
              <TableCell className="text-right">{agg.businessExpenseBySource[s] ? `−${yen(agg.businessExpenseBySource[s])}` : "—"}</TableCell>
              <TableCell className="text-right">{agg.hoursBySource[s] ? `${Math.round(agg.hoursBySource[s] * 10) / 10}時間` : "—"}</TableCell>
              <TableCell className="text-right font-medium">{WORK_SOURCES.includes(s) && h !== null ? yen(h) : "—"}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>合計</TableCell>
          <TableCell className="text-right">{yen(agg.income)}</TableCell>
          <TableCell colSpan={3} />
        </TableRow>
      </TableFooter>
    </Table>
  );
}

function CategoryBars({ agg, compare }: { agg: Agg; compare?: Agg }) {
  const items = EXPENSE_CATEGORIES.filter((c) => agg.expenseByCategory[c] > 0)
    .sort((a, b) => agg.expenseByCategory[b] - agg.expenseByCategory[a])
    .map((c) => {
      const d = compare ? agg.expenseByCategory[c] - (compare.expenseByCategory[c] ?? 0) : null;
      return {
        key: c,
        label: EXPENSE_CATEGORY_LABELS[c],
        value: agg.expenseByCategory[c],
        sub: d !== null && d !== 0 ? `先月比 ${signedYen(d)}` : undefined,
      };
    });
  return <MeterList items={items} emptyText="支出の記録がありません" />;
}

export function AnalysisView() {
  const ctx = useReadyData();
  const months = React.useMemo(() => {
    if (!ctx) return [];
    const start = ctx.data.settings.setupDate ? monthOf(ctx.data.settings.setupDate) : monthOf(ctx.today);
    const first = ctx.data.transactions.reduce((m, t) => (t.deletedAt === null && monthOf(t.date) < m ? monthOf(t.date) : m), start);
    return monthRange(first, monthOf(ctx.today)).reverse();
  }, [ctx]);
  const [month, setMonth] = React.useState<string | null>(null);
  const [year, setYear] = React.useState<number | null>(null);
  if (!ctx) return null;
  const { data, today } = ctx;
  const selMonth = month ?? monthOf(today);
  const selYear = year ?? yearOf(today);
  const years = Array.from(new Set(months.map((m) => yearOf(m)))).sort((a, b) => b - a);
  const report = monthlyReport(data, selMonth, today);
  const cur = summarizeMonth(data.transactions, selMonth, data.settings);
  const prev = summarizeMonth(data.transactions, addMonths(selMonth, -1), data.settings);
  const curAgg = mergeSummaries([cur]);
  const prevAgg = mergeSummaries([prev]);

  const yearMonths = monthRange(makeMonth(selYear, 1), makeMonth(selYear, 12));
  const yearSummaries = yearMonths.map((m) => summarizeMonth(data.transactions, m, data.settings));
  const yearAgg = mergeSummaries(yearSummaries);
  const incomeRows: IncomeRow[] = yearSummaries.map((s) => ({ month: s.month, ...s.incomeBySource }));

  const monthSelect = (
    <Select value={selMonth} onValueChange={setMonth}>
      <SelectTrigger className="w-40" aria-label="月を選択">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {months.map((m) => (
          <SelectItem key={m} value={m}>
            {formatMonthJa(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div>
      <PageHeader title="月間・年間分析" description="振り返りレポートは登録データだけから自動で作成しています（外部のAIは使いません）。" />
      <Tabs defaultValue="report">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="report">月間レポート</TabsTrigger>
          <TabsTrigger value="month">月間</TabsTrigger>
          <TabsTrigger value="year">年間</TabsTrigger>
        </TabsList>

        <TabsContent value="report" className="space-y-4">
          <div className="flex items-center gap-2">{monthSelect}</div>
          <Card>
            <CardHeader>
              <CardTitle>{formatMonthJa(selMonth)}の振り返り</CardTitle>
              <CardDescription>{report?.inProgress ? "今月は途中経過です（月末に確定します）" : "確定した月のレポートです"}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3" data-testid="report-lines">
                {report?.lines.map((l) => (
                  <li key={l.key} className="flex gap-2.5 text-sm leading-relaxed">
                    <span
                      className={cn("mt-2 size-1.5 shrink-0 rounded-full", l.tone === "positive" ? "bg-positive" : l.tone === "warning" ? "bg-warning" : "bg-primary/50")}
                      aria-hidden
                    />
                    <span>{l.text}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          {report && report.categoryChanges.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>先月からの変化（3,000円以上）</CardTitle>
              </CardHeader>
              <CardContent>
                <Table className="num">
                  <TableHeader>
                    <TableRow>
                      <TableHead>カテゴリー</TableHead>
                      <TableHead className="text-right">先月</TableHead>
                      <TableHead className="text-right">この月</TableHead>
                      <TableHead className="text-right">差</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.categoryChanges.map((c) => (
                      <TableRow key={c.category}>
                        <TableCell>{EXPENSE_CATEGORY_LABELS[c.category]}</TableCell>
                        <TableCell className="text-right">{yen(c.previous)}</TableCell>
                        <TableCell className="text-right">{yen(c.current)}</TableCell>
                        <TableCell className={cn("text-right font-medium", c.diff > 0 ? "text-warning" : "text-positive")}>{signedYen(c.diff)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="month" className="space-y-4">
          <div className="flex items-center gap-2">{monthSelect}</div>
          <div className="grid grid-cols-3 gap-3">
            <StatTile label="収入" value={yen(cur.income)} />
            <StatTile label="支出" value={yen(cur.expense)} />
            <StatTile label="貯金額" value={yen(cur.net)} tone={cur.net < 0 ? "warning" : "default"} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>収入構成比</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <IncomeCompositionBar values={cur.incomeBySource} />
                <SourceTable agg={curAgg} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>カテゴリー別の支出</CardTitle>
                <CardDescription>金額の大きい順・先月との差</CardDescription>
              </CardHeader>
              <CardContent>
                <CategoryBars agg={curAgg} compare={prevAgg} />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="year" className="space-y-4">
          <Select value={String(selYear)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-32" aria-label="年を選択">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from(new Set([...years, yearOf(today), yearOf(today) + 1])).sort((a, b) => b - a).map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}年
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="grid grid-cols-3 gap-3">
            <StatTile label={`${selYear}年の収入`} value={yen(yearAgg.income)} />
            <StatTile label={`${selYear}年の支出`} value={yen(yearAgg.expense)} />
            <StatTile label={`${selYear}年の貯金額`} value={yen(yearAgg.net)} tone={yearAgg.net < 0 ? "warning" : "default"} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>月別・収入源別の収入</CardTitle>
            </CardHeader>
            <CardContent>
              <IncomeStackChart rows={incomeRows} />
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>収入源ごとの年間収入・実質時給</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <IncomeCompositionBar values={yearAgg.incomeBySource as Record<IncomeSource, number>} />
                <SourceTable agg={yearAgg} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>カテゴリー別の年間支出</CardTitle>
              </CardHeader>
              <CardContent>
                <CategoryBars agg={yearAgg} />
              </CardContent>
            </Card>
          </div>
          <SectionTitle>月別の収支</SectionTitle>
          <Card className="py-2">
            <CardContent className="px-2 sm:px-4">
              <Table className="num">
                <TableHeader>
                  <TableRow>
                    <TableHead>月</TableHead>
                    <TableHead className="text-right">収入</TableHead>
                    <TableHead className="text-right">支出</TableHead>
                    <TableHead className="text-right">生活費</TableHead>
                    <TableHead className="text-right">貯金額</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {yearSummaries.map((s) => (
                    <TableRow key={s.month}>
                      <TableCell>{monthNumber(s.month)}月</TableCell>
                      <TableCell className="text-right">{yen(s.income)}</TableCell>
                      <TableCell className="text-right">{yen(s.expense)}</TableCell>
                      <TableCell className="text-right">{yen(s.livingExpense)}</TableCell>
                      <TableCell className={cn("text-right font-medium", s.net < 0 && "text-warning")}>{yen(s.net)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell>合計</TableCell>
                    <TableCell className="text-right">{yen(yearAgg.income)}</TableCell>
                    <TableCell className="text-right">{yen(yearAgg.expense)}</TableCell>
                    <TableCell className="text-right">{yen(yearAgg.livingExpense)}</TableCell>
                    <TableCell className="text-right">{yen(yearAgg.net)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

