"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from "recharts";
import { axisYen, yen } from "@/lib/format";
import { monthNumber, yearOf } from "@/lib/calc/dates";
import type { GoalProgress } from "@/lib/calc/goals";
import type { Pace } from "@/lib/calc/projection";
import { useChartTheme, axisTick } from "./theme";
import { ChartTooltip, Legend, TableView } from "./chart-tooltip";

interface Point {
  month: string;
  plan: number;
  actual?: number;
  projection?: number;
}

/** 目標期間の累計貯金：実績・計画・見込み */
export function buildSavingsSeries(goal: GoalProgress, pace: Pace, currentExpected: number): Point[] {
  let planCum = 0;
  let actualCum = 0;
  let projCum = 0;
  const pts: Point[] = [];
  for (const m of goal.months) {
    planCum += goal.plan[m];
    const p: Point = { month: m, plan: planCum };
    if (goal.status !== "before" && m < goal.currentMonth) {
      actualCum += goal.actualByMonth[m] ?? 0;
      p.actual = actualCum;
      projCum = actualCum;
    } else if (m === goal.currentMonth) {
      actualCum += goal.actualByMonth[m] ?? 0;
      p.actual = actualCum;
      // 見込みは先月末の実績から接続
      projCum += currentExpected;
      p.projection = projCum;
    } else {
      projCum += pace.monthly;
      p.projection = projCum;
    }
    pts.push(p);
  }
  // 見込み線を実績線の最後とつなぐ
  const idx = pts.findIndex((p) => p.month === goal.currentMonth);
  if (idx > 0 && pts[idx - 1].actual !== undefined) pts[idx - 1].projection = pts[idx - 1].actual;
  if (goal.status === "before" && pts.length) {
    // 期間前は計画上の見込みのみ（0 から）
    let c = 0;
    for (const p of pts) {
      c += pace.monthly;
      p.projection = c;
    }
  }
  return pts;
}

const fmtMonth = (m: string | number) => `${monthNumber(String(m))}月`;

export function SavingsChart({ data, target, height = 220 }: { data: Point[]; target: number; height?: number }) {
  const c = useChartTheme();
  const year = data.length ? yearOf(data[0].month) : "";
  return (
    <div>
      <Legend
        items={[
          { label: "実績（累計）", color: c.main },
          { label: "見込み", color: c.main, dashed: true },
          { label: "計画", color: c.plan },
        ]}
      />
      <div style={{ height }} className="mt-2" role="img" aria-label={`${year}年の累計貯金の推移グラフ。詳細は下の表で確認できます`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axisTick(c.text)} axisLine={{ stroke: c.axis }} tickLine={false} interval="preserveStartEnd" minTickGap={8} />
            <YAxis tickFormatter={axisYen} tick={axisTick(c.text)} axisLine={false} tickLine={false} width={44} />
            <ReferenceLine y={target} stroke={c.reference} strokeWidth={1} label={{ value: "目標", position: "insideTopLeft", fill: c.text, fontSize: 11 }} />
            <Tooltip content={<ChartTooltip labelFormatter={(l) => `${yearOf(String(l))}年${fmtMonth(l)}`} />} />
            <Line type="monotone" dataKey="plan" name="計画" stroke={c.plan} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="projection" name="見込み" stroke={c.main} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} connectNulls />
            <Line type="monotone" dataKey="actual" name="実績" stroke={c.main} strokeWidth={2} dot={{ r: 3, fill: c.main, stroke: c.surface, strokeWidth: 2 }} activeDot={{ r: 5, stroke: c.surface, strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <TableView>
        <table className="num w-full text-xs">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="py-1 font-medium">月</th>
              <th className="py-1 text-right font-medium">計画（累計）</th>
              <th className="py-1 text-right font-medium">実績（累計）</th>
              <th className="py-1 text-right font-medium">見込み（累計）</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.month} className="border-b last:border-0">
                <td className="py-1">{fmtMonth(d.month)}</td>
                <td className="py-1 text-right">{yen(d.plan)}</td>
                <td className="py-1 text-right">{d.actual !== undefined ? yen(d.actual) : "—"}</td>
                <td className="py-1 text-right">{d.projection !== undefined ? yen(d.projection) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </div>
  );
}
