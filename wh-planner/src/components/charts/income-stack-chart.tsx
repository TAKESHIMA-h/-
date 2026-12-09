"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { INCOME_SOURCES, type IncomeSource } from "@/lib/types";
import { INCOME_SOURCE_LABELS } from "@/lib/constants";
import { axisYen, yen } from "@/lib/format";
import { monthNumber } from "@/lib/calc/dates";
import { useChartTheme, axisTick } from "./theme";
import { ChartTooltip, SwatchLegend, TableView } from "./chart-tooltip";

export type IncomeRow = { month: string } & Record<IncomeSource, number>;

const fmtMonth = (m: string | number) => `${monthNumber(String(m))}月`;

/** 月別・収入源別の積み上げ棒グラフ（色の順序は検証済みの並び） */
export function IncomeStackChart({ rows, sources = INCOME_SOURCES as unknown as IncomeSource[] }: { rows: IncomeRow[]; sources?: IncomeSource[] }) {
  const c = useChartTheme();
  const used = sources.filter((s) => rows.some((r) => r[s] > 0));
  const shown = used.length ? used : sources;
  const top = shown[shown.length - 1];
  return (
    <div>
      <SwatchLegend items={shown.map((s) => ({ label: INCOME_SOURCE_LABELS[s], color: c.income(s) }))} />
      <div className="mt-2 h-56" role="img" aria-label="月別の収入源別収入の積み上げ棒グラフ。詳細は下の表で確認できます">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="25%">
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axisTick(c.text)} axisLine={{ stroke: c.axis }} tickLine={false} interval={0} />
            <YAxis tickFormatter={axisYen} tick={axisTick(c.text)} axisLine={false} tickLine={false} width={44} />
            <Tooltip cursor={{ fill: c.grid, opacity: 0.5 }} content={<ChartTooltip hideZero labelFormatter={fmtMonth} />} />
            {shown.map((s) => (
              <Bar
                key={s}
                dataKey={s}
                name={INCOME_SOURCE_LABELS[s]}
                stackId="income"
                fill={c.income(s)}
                stroke={c.surface}
                strokeWidth={1}
                maxBarSize={24}
                radius={s === top ? [4, 4, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <TableView>
        <table className="num w-full text-xs">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="py-1 font-medium">月</th>
              {shown.map((s) => (
                <th key={s} className="py-1 text-right font-medium">{INCOME_SOURCE_LABELS[s]}</th>
              ))}
              <th className="py-1 text-right font-medium">合計</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month} className="border-b last:border-0">
                <td className="py-1">{fmtMonth(r.month)}</td>
                {shown.map((s) => (
                  <td key={s} className="py-1 text-right">{yen(r[s])}</td>
                ))}
                <td className="py-1 text-right font-medium">{yen(shown.reduce((sum, s) => sum + r[s], 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </div>
  );
}
