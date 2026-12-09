"use client";
import * as React from "react";
import { Progress as ProgressPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

/** 割合メーター。トラックは同じ色の薄い段階（色の意味は tone で切り替える） */
function Progress({
  className,
  value,
  tone = "primary",
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root> & { tone?: "primary" | "positive" | "warning" | "destructive" }) {
  const fill = {
    primary: "bg-primary",
    positive: "bg-positive",
    warning: "bg-warning",
    destructive: "bg-destructive",
  }[tone];
  const track = {
    primary: "bg-primary/15",
    positive: "bg-positive/15",
    warning: "bg-warning/15",
    destructive: "bg-destructive/15",
  }[tone];
  const v = Math.max(0, Math.min(100, value ?? 0));
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn("relative h-2 w-full overflow-hidden rounded-full", track, className)}
      value={v}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn("h-full w-full flex-1 rounded-full transition-all", fill)}
        style={{ transform: `translateX(-${100 - v}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
