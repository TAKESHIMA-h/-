"use client";
import { yen } from "@/lib/format";

interface Item {
  name?: string | number;
  value?: number | string | (number | string)[];
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

/** Recharts 用ツールチップ（値は文字色、系列は色付きの印で示す） */
export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  hideZero = false,
}: {
  active?: boolean;
  payload?: Item[];
  label?: string | number;
  labelFormatter?: (l: string | number) => string;
  hideZero?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const items = payload.filter((p) => p.value !== undefined && p.value !== null && (!hideZero || p.value !== 0));
  if (!items.length) return null;
  return (
    <div className="bg-popover text-popover-foreground rounded-lg border px-3 py-2 text-xs shadow-md">
      {label !== undefined && <div className="mb-1 font-medium">{labelFormatter ? labelFormatter(label) : label}</div>}
      <ul className="space-y-0.5">
        {items.map((p) => (
          <li key={String(p.dataKey)} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full" style={{ background: p.color }} aria-hidden />
              {p.name}
            </span>
            <span className="num font-medium">{typeof p.value === "number" ? yen(p.value) : String(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span
            className="inline-block h-0.5 w-4 rounded"
            style={i.dashed ? { backgroundImage: `linear-gradient(to right, ${i.color} 60%, transparent 40%)`, backgroundSize: "6px 2px" } : { background: i.color }}
            aria-hidden
          />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export function SwatchLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** グラフの数値を表で確認する（色だけに頼らないため） */
export function TableView({ children, summary = "表で見る" }: { children: React.ReactNode; summary?: string }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="text-muted-foreground cursor-pointer text-xs select-none hover:underline">{summary}</summary>
      <div className="mt-2 overflow-x-auto">{children}</div>
    </details>
  );
}
