/**
 * 月間振り返りレポート。登録データだけから文章を組み立てる（AI API は使わない）。
 */
import type { AppData, ISODate, MonthKey } from "../types";
import { EXPENSE_CATEGORIES } from "../types";
import { DAILY_BUDGET_LABELS, EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS, WORK_SOURCES } from "../constants";
import { DAILY_BUDGET_KEYS } from "../types";
import { dailyBudgetStatus } from "./daily-budget";
import { addMonths, firstDayOf, lastDayOf, monthNumber, monthOf, yearOf } from "./dates";
import { manYen, yen } from "../format";
import { effectiveHourly, summarizeMonth, type MonthSummary } from "./ledger";
import { budgetStatus } from "./budget";
import { goalProgress, planAverage } from "./goals";
import { currentMonthExpected, firstFullMonth, projectGoalEnd, savingsPace } from "./projection";
import { goalPeriodLabel } from "./snapshot";

export type ReportTone = "positive" | "neutral" | "warning";

export interface ReportLine {
  key: string;
  tone: ReportTone;
  text: string;
}

export interface CategoryChange {
  category: (typeof EXPENSE_CATEGORIES)[number];
  current: number;
  previous: number;
  diff: number;
}

export interface MonthlyReport {
  month: MonthKey;
  asOf: ISODate;
  inProgress: boolean;
  summary: MonthSummary;
  previous: MonthSummary | null;
  target: number;
  lines: ReportLine[];
  categoryChanges: CategoryChange[];
  hourly: { source: string; hourly: number; hours: number }[];
}

/** 先月比で目立った変化とみなす差額 */
export const CHANGE_THRESHOLD = 3000;

export function monthlyReport(data: AppData, month: MonthKey, today: ISODate): MonthlyReport | null {
  const { settings, transactions: txs } = data;
  const currentMonth = monthOf(today);
  if (month > currentMonth) return null;
  const inProgress = month === currentMonth;
  const asOf = inProgress ? today : lastDayOf(month);
  const label = inProgress ? "今月" : `${monthNumber(month)}月`;
  const lines: ReportLine[] = [];

  const summary = summarizeMonth(txs, month, settings);
  const prevMonth = addMonths(month, -1);
  const start = settings.setupDate ? monthOf(settings.setupDate) : null;
  const previous = start && prevMonth >= start ? summarizeMonth(txs, prevMonth, settings) : null;
  const budget = budgetStatus(settings, txs, asOf);
  const goal = goalProgress(settings, txs, asOf);
  const target = goal.currentTarget;

  // 1. 支出と生活予算
  const room = settings.livingBudget - summary.livingExpense;
  lines.push({
    key: "spending",
    tone: room >= 0 ? "neutral" : "warning",
    text:
      room >= 0
        ? `${label}は${inProgress ? "ここまでに" : ""}合計${yen(summary.livingExpense)}を使用しました。生活予算${yen(settings.livingBudget)}に対して${yen(room)}の余裕があります。`
        : `${label}は${inProgress ? "ここまでに" : ""}合計${yen(summary.livingExpense)}を使用しました。生活予算${yen(settings.livingBudget)}を${yen(-room)}超えています。`,
  });
  if (inProgress && budget.unpaidFixed > 0) {
    lines.push({
      key: "unpaid",
      tone: "neutral",
      text: `このほか、未払いの固定費${yen(budget.unpaidFixed)}を確保しています。`,
    });
  }
  if (!inProgress && budget.unpaidFixed > 0) {
    lines.push({
      key: "unpaid-past",
      tone: "warning",
      text: `${label}の予定支出のうち${budget.unpaidFixedItems.length}件（${yen(budget.unpaidFixed)}）が未確定のため、この金額には含まれていません。支払済みなら確定してください。`,
    });
  }
  // 食費・交際費の日次予算（余りも超過も翌月には持ち越さず、貯金額にそのまま表れる）
  for (const k of DAILY_BUDGET_KEYS) {
    const d = dailyBudgetStatus(settings, txs, asOf, k);
    if (d.monthBudget <= 0) continue;
    const name = DAILY_BUDGET_LABELS[k];
    if (inProgress) {
      lines.push({
        key: `daily-${k}`,
        tone: d.monthRemaining < 0 ? "warning" : "neutral",
        text:
          d.monthRemaining >= 0
            ? `${name}はここまでに${yen(d.monthSpent)}使い、今月の残りは${yen(d.monthRemaining)}です（今日あと使える金額は${yen(d.todayRemaining)}）。`
            : `${name}はここまでに${yen(d.monthSpent)}使い、月間予算${yen(d.monthBudget)}を${yen(-d.monthRemaining)}超えています。`,
      });
    } else if (d.monthRemaining >= 0) {
      lines.push({
        key: `daily-${k}`,
        tone: "positive",
        text: `${name}は${yen(d.monthSpent)}で、予算${yen(d.monthBudget)}に対して${yen(d.monthRemaining)}余りました。余った分は翌月に繰り越さず、この月の貯金額に含まれています。`,
      });
    } else {
      lines.push({
        key: `daily-${k}`,
        tone: "warning",
        text: `${name}は${yen(d.monthSpent)}で、予算${yen(d.monthBudget)}を${yen(-d.monthRemaining)}超えました。翌月の予算には持ち越しませんが、この月の貯金額はその分少なくなっています。`,
      });
    }
  }

  const outside = summary.businessExpense + summary.excludedExpense;
  if (outside > 0) {
    lines.push({
      key: "outside",
      tone: "neutral",
      text: `生活予算の対象外の支出（必要経費・ワーホリ準備費など）が${yen(outside)}あります。`,
    });
  }

  // 2. 貯金額と目標
  if (target > 0) {
    const diff = summary.net - target;
    lines.push({
      key: "savings",
      tone: diff >= 0 ? "positive" : inProgress ? "neutral" : "warning",
      text:
        diff >= 0
          ? `${label}の貯金額は${yen(summary.net)}です。目標の${yen(target)}を${yen(diff)}上回っています。`
          : inProgress
            ? `${label}の貯金額は現在${yen(summary.net)}です。目標の${yen(target)}まであと${yen(-diff)}です。`
            : `${label}の貯金額は${yen(summary.net)}でした。目標の${yen(target)}に${yen(-diff)}届きませんでした。`,
    });
  } else {
    lines.push({ key: "savings", tone: "neutral", text: `${label}の貯金額は${yen(summary.net)}です。` });
  }

  // 3. 収入の内訳
  if (summary.income > 0) {
    const parts: string[] = [];
    for (const src of [...WORK_SOURCES, "allowance", "other"] as const) {
      if (summary.incomeBySource[src] > 0) parts.push(`${INCOME_SOURCE_LABELS[src]} ${yen(summary.incomeBySource[src])}`);
    }
    lines.push({
      key: "income",
      tone: "neutral",
      text: `収入は合計${yen(summary.income)}（${parts.join("、")}）でした。`,
    });
  }

  // 4. 先月との比較
  const categoryChanges: CategoryChange[] = [];
  if (previous) {
    for (const c of EXPENSE_CATEGORIES) {
      const cur = summary.expenseByCategory[c];
      const prev = previous.expenseByCategory[c];
      if (Math.abs(cur - prev) >= CHANGE_THRESHOLD) {
        categoryChanges.push({ category: c, current: cur, previous: prev, diff: cur - prev });
      }
    }
    categoryChanges.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
    // 進行中の月は「増えた」ものだけ（月末まで減少は確定しないため）
    const shown = categoryChanges.filter((c) => !inProgress || c.diff > 0).slice(0, 3);
    for (const c of shown) {
      lines.push({
        key: `change-${c.category}`,
        tone: c.diff > 0 ? "warning" : "positive",
        text: `先月と比較して${EXPENSE_CATEGORY_LABELS[c.category]}が${yen(Math.abs(c.diff))}${c.diff > 0 ? "増加" : "減少"}しています。`,
      });
    }
    const incomeDiff = summary.workIncome - previous.workIncome;
    if (!inProgress && Math.abs(incomeDiff) >= CHANGE_THRESHOLD) {
      lines.push({
        key: "change-income",
        tone: incomeDiff > 0 ? "positive" : "neutral",
        text: `アルバイト収入は先月より${yen(Math.abs(incomeDiff))}${incomeDiff > 0 ? "増えました" : "減りました"}。`,
      });
    }
  }

  // 5. 実質時給
  const hourly: MonthlyReport["hourly"] = [];
  for (const src of WORK_SOURCES) {
    const h = effectiveHourly(
      summary.incomeWithHoursBySource[src],
      summary.hoursBySource[src],
      summary.businessExpenseBySource[src],
      summary.incomeBySource[src],
    );
    if (h !== null) hourly.push({ source: INCOME_SOURCE_LABELS[src], hourly: h, hours: summary.hoursBySource[src] });
  }
  if (hourly.length) {
    lines.push({
      key: "hourly",
      tone: "neutral",
      text: `実質時給は${hourly.map((h) => `${h.source} ${yen(h.hourly)}`).join("、")}でした（勤務時間を入力した分）。`,
    });
  }

  // 6. 期間末の見込みと必要額
  const period = goalPeriodLabel(settings);
  const planMonthly = goal.status === "active" ? goal.avgRequiredInclCurrent : planAverage(settings);
  // 完了した月のレポートでは、その月も含めた直近の実績でペースを出す
  const paceDate = inProgress ? asOf : firstDayOf(addMonths(month, 1));
  const pace = savingsPace(settings, txs, paceDate, planMonthly);
  const endYear = yearOf(settings.goal.endMonth);
  const periodEnd = `${endYear}年${monthNumber(settings.goal.endMonth)}月末`;
  if (goal.status === "active") {
    const expected = currentMonthExpected(settings, txs, asOf, pace.monthly);
    const projection = projectGoalEnd(goal, pace, inProgress ? expected : summary.net);
    lines.push({
      key: "projection",
      tone: projection >= settings.goal.amount ? "positive" : "neutral",
      text:
        pace.basis === "actual"
          ? `現在のペースでは、${periodEnd}までに${manYen(projection)}の追加貯金ができる見込みです。`
          : `丸1か月分の記録がたまるまでは計画値で計算しています。計画どおりなら${periodEnd}までに${manYen(projection)}の追加貯金になります。`,
    });
    const achieved = goal.achievedToDate;
    if (achieved >= settings.goal.amount) {
      lines.push({ key: "required", tone: "positive", text: `${period}の追加貯金目標を達成しています。` });
    } else if (goal.avgRequiredAfterCurrent !== null) {
      lines.push({
        key: "required",
        tone: "neutral",
        text: `年間目標を達成するためには、残りの期間で毎月平均${yen(goal.avgRequiredAfterCurrent)}の貯金が必要です。`,
      });
    } else {
      const rest = settings.goal.amount - achieved;
      lines.push({
        key: "required",
        tone: "neutral",
        text: `${period}の目標まで、あと${yen(rest)}です。`,
      });
    }
  } else if (goal.status === "before") {
    const ffm = firstFullMonth(settings);
    lines.push({
      key: "projection",
      tone: "neutral",
      text:
        pace.basis === "actual"
          ? `現在のペース（月平均${yen(pace.monthly)}）が続くと、${period}の1年間で約${manYen(pace.monthly * goal.months.length)}の追加貯金になる見込みです。`
          : `${period}の目標期間はまだ始まっていません。${ffm ? `${monthNumber(ffm)}月の記録が終わると、実績にもとづくペースを表示します。` : ""}`,
    });
  }

  return { month, asOf, inProgress, summary, previous, target, lines, categoryChanges, hourly };
}
