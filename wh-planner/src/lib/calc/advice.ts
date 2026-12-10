/**
 * 自動アドバイス。登録データから計算した数字だけを根拠に、落ち着いた表現で伝える。
 * 節約を強制したり不安をあおったりせず、「あといくら」「このままなら」を示す。
 */
import type { AppData } from "../types";
import { DAILY_BUDGET_KEYS } from "../types";
import { DAILY_BUDGET_LABELS, EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS, WORK_SOURCES } from "../constants";
import { formatDateJa, formatMonthJa } from "./dates";
import { manYen, pct, yen } from "../format";
import { effectiveHourly, summarizeMonth } from "./ledger";
import type { Snapshot } from "./snapshot";
import { goalPeriodLabel } from "./snapshot";
import { isFixedCostActiveIn } from "./fixedCosts";

export type AdviceLevel = "warning" | "info" | "positive";

export interface Advice {
  id: string;
  level: AdviceLevel;
  text: string;
  detail?: string;
  href?: string;
}

const ORDER: Record<AdviceLevel, number> = { warning: 0, info: 1, positive: 2 };

/** 直近の勤務時間データから、収入源ごとの実質時給（最も高いもの）を返す */
export function bestHourly(data: AppData, months: string[]): { source: string; hourly: number } | null {
  let best: { source: string; hourly: number } | null = null;
  for (const src of WORK_SOURCES) {
    let inc = 0,
      hours = 0,
      exp = 0,
      total = 0;
    for (const m of months) {
      const s = summarizeMonth(data.transactions, m, data.settings);
      inc += s.incomeWithHoursBySource[src];
      hours += s.hoursBySource[src];
      exp += s.businessExpenseBySource[src];
      total += s.incomeBySource[src];
    }
    const h = effectiveHourly(inc, hours, exp, total);
    if (h !== null && h > 0 && (!best || h > best.hourly)) best = { source: INCOME_SOURCE_LABELS[src], hourly: h };
  }
  return best;
}

export function buildAdvice(data: AppData, snap: Snapshot): Advice[] {
  const { settings, fixedCosts } = data;
  const out: Advice[] = [];
  const b = snap.budget;
  const g = snap.goal;
  const period = goalPeriodLabel(settings);

  // 0. 前の月以前の未確定の固定費（月をまたいだもの）
  if (snap.pastUnpaid.length) {
    const total = snap.pastUnpaid.reduce((s, t) => s + t.amount, 0);
    const months = Array.from(new Set(snap.pastUnpaid.map((t) => formatMonthJa(t.date.slice(0, 7)))));
    out.push({
      id: "past-unpaid-fixed",
      level: "warning",
      text: `${months.join("・")}の予定支出${snap.pastUnpaid.length}件（${yen(total)}）が未確定のままです。`,
      detail: "支払った場合は実際の金額で確定、支払わなかった場合は「支払わなかった」で取り消してください。確定するまでその月の支出・貯金額には含まれません。",
      href: "/reconcile/",
    });
  }

  // 1. 支払日を過ぎた未確定の固定費
  const overdue = b.unpaidFixedItems.filter((t) => t.date < snap.today);
  if (overdue.length) {
    const first = overdue[0];
    out.push({
      id: "overdue-fixed",
      level: "info",
      text: `支払日を過ぎた未確定の予定支出が${overdue.length}件あります（${first.memo || EXPENSE_CATEGORY_LABELS[first.category ?? "other"]} ${yen(first.amount)}・${formatDateJa(first.date)}）。`,
      detail: "支払済みなら実際の金額で確定してください。予定額のまま確保しているので、二重には計上されません。",
      href: "/reconcile/",
    });
  }

  // 1b. 入金日を過ぎた未確定の予定収入（給料・仕送りなど）
  const incomeDue = snap.pending.filter((t) => t.type === "income");
  if (incomeDue.length) {
    const total = incomeDue.reduce((s, t) => s + t.amount, 0);
    out.push({
      id: "pending-income",
      level: "info",
      text: `入金日を過ぎた未確定の予定収入が${incomeDue.length}件（${yen(total)}）あります。`,
      detail: "受け取った額で確定すると、実績（貯金額）に入ります。受け取らなかった場合は取り消してください。",
      href: "/reconcile/",
    });
  }

  // 2. 生活予算の超過と翌月以降への影響
  if (b.overBudget > 0) {
    const months = g.status === "active" ? g.remainingMonthsInclCurrent - 1 : 0;
    const perMonth = months > 0 ? Math.ceil(b.overBudget / months) : 0;
    out.push({
      id: "over-budget",
      level: "warning",
      text: `今月の生活費（未払いの予定支出を含む）が生活予算を${yen(b.overBudget)}超えています。`,
      detail:
        perMonth > 0
          ? `収入で補えない場合、今月の貯金が${yen(b.overBudget)}減り、来月以降の必要貯金額が月あたり約${yen(perMonth)}増えます。`
          : `収入で補えない場合、今月の貯金が${yen(b.overBudget)}減ります。`,
      href: "/budget/",
    });
  } else if (b.projectedLivingSpend !== null && b.projectedLivingSpend > b.livingBudget) {
    // 3. ペース超過の見込み
    const over = b.projectedLivingSpend - b.livingBudget;
    out.push({
      id: "pace-over",
      level: "warning",
      text: `現在の支出ペースでは、月末に生活予算を約${yen(over)}超える可能性があります。`,
      detail: `今月あと自由に使えるお金は${yen(b.freeToSpend)}（残り${b.daysLeft}日）です。`,
      href: "/budget/",
    });
  }

  // 3b. 食費・交際費の日次予算
  for (const k of DAILY_BUDGET_KEYS) {
    const d = snap.daily[k];
    const label = DAILY_BUDGET_LABELS[k];
    if (d.monthBudget <= 0) continue;
    if (d.monthRemaining < 0) {
      out.push({
        id: `daily-month-over-${k}`,
        level: "warning",
        text: `今月の${label}が月間予算（${yen(d.monthBudget)}）を${yen(-d.monthRemaining)}超えています。`,
        detail: "超えた分は来月の日次予算には持ち越しませんが、今月の貯金額はその分少なくなります。",
        href: "/budget/",
      });
    } else if (d.todayRemaining < 0) {
      out.push({
        id: `daily-today-over-${k}`,
        level: "warning",
        text: `${label}が今日の予算を${yen(-d.todayRemaining)}超えています。`,
        detail:
          d.tomorrowBase !== null
            ? `超えた分は明日の予算から差し引かれます（明日使える金額は${yen(d.todayRemaining + d.tomorrowBase)}）。`
            : "今日は月末なので、明日（1日）から予算はリセットされます。超えた分は今月の貯金額に反映されます。",
        href: "/budget/",
      });
    } else if (d.carryIn < 0) {
      out.push({
        id: `daily-carry-minus-${k}`,
        level: "info",
        text: `${label}は前日までに${yen(-d.carryIn)}使いすぎたため、今日使える金額は${yen(d.available)}です。`,
        detail: `基本予算${yen(d.base)}から差し引いています。月が変わるとリセットされます。`,
        href: "/budget/",
      });
    }
  }

  // 3c. 予算の合計が生活予算を超えていないか
  if (b.plannedTotal > b.livingBudget) {
    out.push({
      id: "planned-over-living",
      level: "info",
      text: `固定費などの予算と食費・交際費の日次予算の合計（${yen(b.plannedTotal)}）が、生活予算（${yen(b.livingBudget)}）を${yen(b.plannedTotal - b.livingBudget)}上回っています。`,
      detail: "日次予算どおりに使うと、その分はアルバイト収入などでまかなうことになります。月間予算の画面で生活予算か日次予算を見直せます。",
      href: "/budget/",
    });
  }

  // 4. カテゴリー予算（固定費のカテゴリーは一度に払うので除外）
  const fixedCats = new Set(
    fixedCosts.filter((f) => isFixedCostActiveIn(f, snap.month)).map((f) => f.category),
  );
  for (const c of b.categories) {
    if (fixedCats.has(c.category)) continue;
    const label = EXPENSE_CATEGORY_LABELS[c.category];
    if (c.spent > c.budget) {
      out.push({
        id: `cat-over-${c.category}`,
        level: "warning",
        text: `今月の${label}が予算を${yen(c.spent - c.budget)}超えています（予算${yen(c.budget)}）。`,
        href: "/budget/",
      });
    } else if (c.ratio >= 0.8) {
      out.push({
        id: `cat-80-${c.category}`,
        level: "info",
        text: `今月の${label}が予算の${pct(c.ratio)}に達しています（残り${yen(c.budget - c.spent)}）。`,
        href: "/budget/",
      });
    }
  }

  // 5. 今月あといくら稼げば貯金目標を達成できるか
  const e = snap.earnings;
  if (e.target > 0) {
    if (e.remaining > 0) {
      const months = [snap.month];
      const hourly = bestHourly(data, [...months, ...snap.pace.monthsUsed]);
      out.push({
        id: "earn-remaining",
        level: "info",
        text: `今月はあと${yen(e.remaining)}稼ぐと、貯金目標（${yen(e.target)}）を達成できます。`,
        detail: hourly
          ? `${hourly.source}の実質時給（${yen(hourly.hourly)}）なら、約${Math.ceil(e.remaining / hourly.hourly)}時間分です。`
          : e.allowancePending > 0
            ? `未受取の仕送り（${yen(e.allowancePending)}）を受け取る前提で計算しています。`
            : undefined,
        href: "/budget/",
      });
    } else {
      out.push({
        id: "earn-done",
        level: "positive",
        text: `今月の収入は、貯金目標（${yen(e.target)}）を達成できる水準に届いています。`,
        detail: "予算内で過ごせば、目標どおり貯金できます。",
      });
    }
  }

  // 6. 年間収入の基準
  for (const t of snap.thresholds) {
    const name = t.threshold.name;
    if (t.current > t.threshold.amount) {
      out.push({
        id: `th-over-${t.threshold.id}`,
        level: "warning",
        text: `年間収入が設定した基準「${name}」（${manYen(t.threshold.amount)}）を${yen(t.current - t.threshold.amount)}上回っています。`,
        detail: "扶養の条件は税法・健康保険で異なります。影響があるかは保護者や加入先に確認してください。",
        href: "/income/",
      });
    } else if (t.ratio >= 0.8) {
      out.push({
        id: `th-near-${t.threshold.id}`,
        level: "warning",
        text: `年間収入が設定した基準「${name}」の${pct(t.ratio)}に達しています（残り${yen(t.remaining)}）。`,
        detail: t.monthlyRoom !== null ? `今年の残りは月平均${yen(t.monthlyRoom)}までが基準内の目安です。` : undefined,
        href: "/income/",
      });
    } else if (t.projected !== null && t.projected > t.threshold.amount && t.crossingMonth) {
      out.push({
        id: `th-proj-${t.threshold.id}`,
        level: "info",
        text: `今のペースだと、${formatMonthJa(t.crossingMonth)}ごろに基準「${name}」（${manYen(t.threshold.amount)}）を超える見込みです。`,
        detail: `年間見込み${manYen(t.projected)}。基準内に収める場合、今年の残りは月平均${yen(t.monthlyRoom ?? 0)}が目安です。`,
        href: "/income/",
      });
    }
  }

  // 7. 貯金ペースと年間目標
  if (g.status === "active") {
    if (snap.pace.basis === "actual") {
      if (snap.pace.monthly >= g.avgRequiredInclCurrent) {
        out.push({
          id: "pace-good",
          level: "positive",
          text: `現在の貯金ペース（月平均${yen(snap.pace.monthly)}）は、${period}の目標に必要なペース（${yen(g.avgRequiredInclCurrent)}）を上回っています。`,
          detail: `このペースなら期間末に約${manYen(snap.goalEndProjection)}の追加貯金になる見込みです。`,
          href: "/goals/",
        });
      } else {
        out.push({
          id: "pace-short",
          level: "info",
          text: `${period}の目標まで、残り${g.remainingMonthsInclCurrent}か月で月平均${yen(g.avgRequiredInclCurrent)}の貯金が必要です（現在のペースは${yen(snap.pace.monthly)}）。`,
          detail: `差は月あたり${yen(g.avgRequiredInclCurrent - snap.pace.monthly)}です。`,
          href: "/goals/",
        });
      }
    }
    if (g.achievedToDate >= settings.goal.amount) {
      out.push({
        id: "goal-achieved",
        level: "positive",
        text: `${period}の追加貯金目標（${manYen(settings.goal.amount)}）を達成しました。`,
      });
    }
  } else if (g.status === "before") {
    out.push({
      id: "goal-before",
      level: "info",
      text: `${period}の貯金目標の期間は${formatMonthJa(settings.goal.startMonth)}から始まります。`,
      detail: `計画では月${yen(g.currentTarget)}ずつ貯めると目標に届きます。今のうちに記録の習慣をつけておくと、ペースの予測が正確になります。`,
      href: "/goals/",
    });
  }

  // 8. 予算の余裕
  if (
    b.overBudget === 0 &&
    b.projectedLivingSpend !== null &&
    b.projectedLivingSpend <= b.livingBudget * 0.9
  ) {
    out.push({
      id: "budget-room",
      level: "positive",
      text: `今月は予算に余裕があります（月末の見込みで約${yen(b.livingBudget - b.projectedLivingSpend)}残ります）。`,
      detail: "余った分は翌月に繰り越さず、そのまま今月の貯金額になります。",
    });
  }

  // 9. 目的別資金の割当過多
  if (snap.funds.overAllocated > 0) {
    out.push({
      id: "funds-over",
      level: "warning",
      text: `目的別資金の割当合計が貯金額を${yen(snap.funds.overAllocated)}上回っています。`,
      detail: "支出で貯金が減ったためです。重複して数えないよう、割当を見直してください。",
      href: "/assets/",
    });
  }

  // 10. 渡航前の総貯金目標
  if (settings.preDepartureTotalGoal && snap.daysToDeparture > 0) {
    const diff = snap.departure.byPace - settings.preDepartureTotalGoal;
    out.push(
      diff >= 0
        ? {
            id: "departure-goal",
            level: "positive",
            text: `今のペースなら、渡航時に総貯金目標（${manYen(settings.preDepartureTotalGoal)}）を約${manYen(diff)}上回る見込みです。`,
            href: "/goals/",
          }
        : {
            id: "departure-goal",
            level: "info",
            text: `今のペースだと、渡航時の貯金は総貯金目標（${manYen(settings.preDepartureTotalGoal)}）に約${manYen(-diff)}届かない見込みです。`,
            detail:
              snap.departure.monthsAfterCurrent > 0
                ? `渡航までの残り期間で、月あたり約${yen(Math.ceil(-diff / (snap.departure.monthsAfterCurrent + 1)))}多く貯めると届きます。`
                : undefined,
            href: "/simulation/",
          },
    );
  }

  return out.sort((a, b2) => ORDER[a.level] - ORDER[b2.level]);
}
