import * as React from "react";
import { cn } from "@/lib/utils";

export type Tone = "default" | "positive" | "warning" | "destructive" | "muted";

const toneClass: Record<Tone, string> = {
  default: "text-foreground",
  positive: "text-positive",
  warning: "text-warning",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
};

/** 数値タイル: ラベル・値・補足 */
export function StatTile({
  label,
  value,
  sub,
  tone = "default",
  icon,
  className,
  testId,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
  icon?: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cn("bg-card rounded-xl border p-4 shadow-xs", className)} data-testid={testId}>
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        {icon}
        {label}
      </div>
      <div className={cn("mt-1.5 text-xl font-semibold tracking-tight sm:text-2xl", toneClass[tone])}>{value}</div>
      {sub && <div className="text-muted-foreground mt-1 text-xs leading-relaxed">{sub}</div>}
    </div>
  );
}

/** 一覧の1行（ラベルと金額） */
export function Row({
  label,
  value,
  tone = "default",
  hint,
  strong,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  tone?: Tone;
  hint?: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <div className={cn("text-sm", strong ? "font-semibold" : "text-muted-foreground")}>{label}</div>
        {hint && <div className="text-muted-foreground text-[11px]">{hint}</div>}
      </div>
      <div className={cn("num shrink-0 text-sm", strong && "text-base font-semibold", toneClass[tone])}>{value}</div>
    </div>
  );
}

export function toneOf(n: number, zeroTone: Tone = "default"): Tone {
  if (n > 0) return "positive";
  if (n < 0) return "warning";
  return zeroTone;
}
