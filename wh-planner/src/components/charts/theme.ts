"use client";
import { useTheme } from "next-themes";
import { INCOME_SOURCE_COLORS, SCENARIO_COLORS } from "@/lib/constants";
import type { IncomeSource, ScenarioKey } from "@/lib/types";

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return {
    dark,
    surface: dark ? "#111a2c" : "#ffffff",
    grid: dark ? "#222e44" : "#e7e9ee",
    axis: dark ? "#3a4862" : "#c2c8d2",
    text: dark ? "#9aa5b8" : "#5f6b7c",
    main: dark ? "#8db4ec" : "#1b365d",
    plan: dark ? "#5d6a80" : "#9aa5b5",
    reference: dark ? "#fb923c" : "#c2410c",
    income: (s: IncomeSource) => INCOME_SOURCE_COLORS[s][dark ? "dark" : "light"],
    scenario: (k: ScenarioKey) => SCENARIO_COLORS[k][dark ? "dark" : "light"],
  };
}

export const axisTick = (fill: string) => ({ fill, fontSize: 11 });
