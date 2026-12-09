"use client";

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { axisYen, yen } from "@/lib/format";
import { monthNumber, yearOf } from "@/lib/calc/dates";
import type { SimResult } from "@/lib/calc/simulation";
import { SCENARIO_LABELS } from "@/lib/constants";
import { useChartTheme, axisTick } from "./theme";
import { ChartTooltip, Legend, TableView } from "./chart-tooltip";

const fmt = (m: string | number) => `${String(yearOf(String(m))).slice(2)}/${monthNumber(String(m))}`;

export function ScenarioChart({ results, postReturnFund, departureMonth }: { results: SimResult[]; postReturnFund: number; departureMonth: string }) {
  const c = useChartTheme();
  const months = Array.from(new Set(results.flatMap((r) => r.timeline.map((p) => p.month)))).sort();
  const data = months.map((m) => {
    const row: Record<string, number | string> = { month: m };
    for (const r of results) {
      const pts = r.timeline.filter((p) => p.month === m);
      if (pts.length) row[r.scenario] = pts[pts.length - 1].balance;
    }
    return row;
  });
  return (
    <div>
      <Legend
        items={[
          ...results.map((r) => ({ label: SCENARIO_LABELS[r.scenario], color: c.scenario(r.scenario) })),
          { label: "帰国後の就活資金", color: c.reference },
        ]}
      />
      <div className="mt-2 h-64" role="img" aria-label="シナリオ別の資金残高の推移グラフ。詳細は下の表で確認できます">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={c.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={fmt} tick={axisTick(c.text)} axisLine={{ stroke: c.axis }} tickLine={false} minTickGap={16} />
            <YAxis tickFormatter={axisYen} tick={axisTick(c.text)} axisLine={false} tickLine={false} width={48} />
            <ReferenceLine y={postReturnFund} stroke={c.reference} strokeWidth={1.5} />
            <ReferenceLine y={0} stroke={c.axis} />
            <ReferenceLine x={departureMonth} stroke={c.axis} label={{ value: "渡航", position: "insideTopRight", fill: c.text, fontSize: 11 }} />
            <Tooltip content={<ChartTooltip labelFormatter={(l) => `${yearOf(String(l))}年${monthNumber(String(l))}月`} />} />
            {results.map((r) => (
              <Line key={r.scenario} dataKey={r.scenario} name={SCENARIO_LABELS[r.scenario]} stroke={c.scenario(r.scenario)} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <TableView>
        <table className="num w-full text-xs">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="py-1 font-medium">月</th>
              {results.map((r) => (
                <th key={r.scenario} className="py-1 text-right font-medium">{SCENARIO_LABELS[r.scenario]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={String(d.month)} className="border-b last:border-0">
                <td className="py-1">{fmt(String(d.month))}</td>
                {results.map((r) => (
                  <td key={r.scenario} className="py-1 text-right">{typeof d[r.scenario] === "number" ? yen(d[r.scenario] as number) : "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </div>
  );
}
