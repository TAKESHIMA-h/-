"use client";

import { INCOME_SOURCE_LABELS } from "@/lib/constants";
import type { IncomeSource } from "@/lib/types";
import { pct, yen } from "@/lib/format";
import { useChartTheme } from "./theme";
import { SwatchLegend } from "./chart-tooltip";

/** 収入構成比（1つの全体を最大5つに分ける帯グラフ） */
export function IncomeCompositionBar({ values }: { values: Partial<Record<IncomeSource, number>> }) {
  const c = useChartTheme();
  const parts = (Object.keys(INCOME_SOURCE_LABELS) as IncomeSource[])
    .map((s) => ({ s, v: values[s] ?? 0 }))
    .filter((p) => p.v > 0);
  const total = parts.reduce((s, p) => s + p.v, 0);
  if (total <= 0) return <p className="text-muted-foreground text-sm">収入の記録がまだありません。</p>;
  return (
    <div>
      <div className="flex h-7 w-full gap-0.5" role="img" aria-label={parts.map((p) => `${INCOME_SOURCE_LABELS[p.s]} ${pct(p.v / total)}`).join("、")}>
        {parts.map((p) => {
          const share = p.v / total;
          const darkText = p.s === "allowance" && !c.dark;
          return (
            <div
              key={p.s}
              className="flex items-center overflow-hidden rounded px-1.5 text-[11px] font-medium"
              style={{ width: `${share * 100}%`, background: c.income(p.s), color: darkText ? "#0b0b0b" : "#ffffff" }}
              title={`${INCOME_SOURCE_LABELS[p.s]}: ${yen(p.v)}（${pct(share)}）`}
            >
              {share >= 0.12 ? pct(share) : ""}
            </div>
          );
        })}
      </div>
      <div className="mt-2">
        <SwatchLegend items={parts.map((p) => ({ label: `${INCOME_SOURCE_LABELS[p.s]} ${yen(p.v)}`, color: c.income(p.s) }))} />
      </div>
    </div>
  );
}
