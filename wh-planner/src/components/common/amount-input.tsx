"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { parseYen } from "@/lib/format";

/**
 * 金額入力。スマホでは数字キーボードが出て、入力中にカンマ区切りで表示する。
 * value は円の整数（未入力は null）。
 */
export function AmountInput({
  value,
  onChange,
  allowNegative = false,
  size = "default",
  className,
  suffix = "円",
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "size"> & {
  value: number | null;
  onChange: (v: number | null) => void;
  allowNegative?: boolean;
  size?: "default" | "lg";
  suffix?: string;
}) {
  const [text, setText] = React.useState(value === null ? "" : value.toLocaleString("ja-JP"));
  const last = React.useRef<number | null>(value);

  React.useEffect(() => {
    if (value !== last.current) {
      setText(value === null ? "" : value.toLocaleString("ja-JP"));
      last.current = value;
    }
  }, [value]);

  return (
    <div className={cn("relative", className)}>
      <input
        inputMode={allowNegative ? "text" : "numeric"}
        autoComplete="off"
        className={cn(
          "border-input bg-card placeholder:text-muted-foreground num w-full rounded-md border pr-9 pl-3 text-right shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/30 focus-visible:ring-[3px] aria-invalid:border-destructive",
          size === "lg" ? "h-16 text-3xl font-semibold tracking-tight" : "h-10 text-base md:text-sm",
        )}
        value={text}
        onChange={(e) => {
          const raw = e.target.value;
          const parsed = parseYen(raw);
          const v = parsed === null ? null : allowNegative ? parsed : Math.abs(parsed);
          last.current = v;
          onChange(v);
          const neg = allowNegative && /^\s*[-−ー]/.test(raw);
          setText(v === null ? (neg ? "-" : raw.replace(/[^\d０-９,，-]/g, "")) : (neg && v === 0 ? "-" : v.toLocaleString("ja-JP")));
        }}
        {...props}
      />
      <span
        className={cn(
          "text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2",
          size === "lg" ? "text-lg" : "text-sm",
        )}
      >
        {suffix}
      </span>
    </div>
  );
}
