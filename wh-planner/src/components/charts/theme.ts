"use client";
import { useTheme } from "next-themes";
import { INCOME_SOURCE_COLORS, SCENARIO_COLORS } from "@/lib/constants";
import type { IncomeSource, ScenarioKey } from "@/lib/types";

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return {
    dark,
    // globals.css の --chart-* と同じ値（黒・グレーの線に、目標線だけオレンジ）
    surface: dark ? "#1e1e1e" : "#ffffff",
    grid: dark ? "#2e2e2e" : "#ebebeb",
    axis: dark ? "#474747" : "#c4c4c4",
    text: dark ? "#a6a6a6" : "#5f5f5f",
    main: dark ? "#eeeeee" : "#1f1f1f",
    plan: dark ? "#7a7a7a" : "#8c8c8c",
    reference: dark ? "#fb923c" : "#c2410c",
    income: (s: IncomeSource) => INCOME_SOURCE_COLORS[s][dark ? "dark" : "light"],
    scenario: (k: ScenarioKey) => SCENARIO_COLORS[k][dark ? "dark" : "light"],
  };
}

export const axisTick = (fill: string) => ({ fill, fontSize: 11 });
