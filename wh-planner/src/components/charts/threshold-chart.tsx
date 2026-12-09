"use client";

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisYen } from "@/lib/format";
import { monthNumber } from "@/lib/calc/dates";
import { useChartTheme, axisTick } from "./theme";
import { ChartTooltip, Legend } from "./chart-tooltip";

const fmtMonth = (m: string | number) => `${monthNumber(String(m))}月`;

/** 年間収入の累計と基準額 */
export function ThresholdChart({
  months,
  cumulative,
  projection,
  threshold,
}: {
  months: string[];
  cumulative: { month: string; value: number }[];
  projection: { month: string; value: number }[];
  threshold: number;
}) {
  const c = useChartTheme();
  const data = months.map((m) => ({
    month: m,
    actual: cumulative.find((x) => x.month === m)?.value,
    projection: projection.find((x) => x.month === m)?.value,
  }));
  const maxVal = Math.max(threshold * 1.1, ...data.map((d) => Math.max(d.actual ?? 0, d.projection ?? 0)), 1);
  // 目盛りを等間隔（10万円単位）にする
  const step = Math.ceil(maxVal / 4 / 100000) * 100000;
  const ticks = [0, step, step * 2, step * 3, step * 4];
  return (
    <div>
      <Legend
        items={[
          { label: "累計（実績）", color: c.main },
          { label: "見込み", color: c.main, dashed: true },
          { label: "基準額", color: c.reference },
        ]}
      />
      <div className="mt-2 h-52" role="img" aria-label="年間収入の累計と基準額のグラフ">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={fmtMonth} tick={axisTick(c.text)} axisLine={{ stroke: c.axis }} tickLine={false} interval="preserveStartEnd" minTickGap={6} />
            <YAxis tickFormatter={axisYen} tick={axisTick(c.text)} axisLine={false} tickLine={false} width={44} domain={[0, step * 4]} ticks={ticks} />
            <ReferenceLine y={threshold} stroke={c.reference} strokeWidth={1.5} label={{ value: "基準", position: "insideTopLeft", fill: c.text, fontSize: 11 }} />
            <Tooltip content={<ChartTooltip labelFormatter={fmtMonth} />} />
            <Line dataKey="projection" name="見込み" stroke={c.main} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} connectNulls />
            <Line dataKey="actual" name="累計" stroke={c.main} strokeWidth={2} dot={{ r: 3, fill: c.main, stroke: c.surface, strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
