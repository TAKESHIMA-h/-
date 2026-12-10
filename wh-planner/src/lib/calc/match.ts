/**
 * 予定と実績の照合。手入力・CSV 取り込みの記録が、どの予定の実績にあたるかを探す。
 * 見つかった予定は新しい記録を作らずに確定する（または実績を予定にまとめる）ので、二重に計上されない。
 */
import type { ExpenseCategory, IncomeSource, ISODate, Transaction } from "../types";
import { diffDays, monthOf } from "./dates";

export interface MatchQuery {
  type: Transaction["type"];
  date: ISODate;
  category?: ExpenseCategory | null;
  incomeSource?: IncomeSource | null;
  amount?: number | null;
}

/** 予定の種類ごとに、実績の日付がどれだけずれていても同じものとみなすか */
function withinWindow(p: Transaction, date: ISODate): boolean {
  const d = diffDays(p.date, date);
  // 固定収支（家賃・仕送りなど）は同じ月なら同じもの
  if (p.fixedCostId) return monthOf(date) === (p.period ?? monthOf(p.date));
  // サブスク・カレンダーの予定は日付の近いもの（引き落としや給料日のずれを考えて前3日〜後7日）
  return d >= -3 && d <= 7;
}

/** 照合できる未確定の予定（近い順） */
export function plannedCandidates(txs: Transaction[], q: MatchQuery, opts: { anyCategory?: boolean } = {}): Transaction[] {
  if (q.type !== "income" && q.type !== "expense") return [];
  const out = txs.filter((p) => {
    if (p.deletedAt !== null || p.status !== "planned" || p.type !== q.type) return false;
    if (q.type === "expense" && !opts.anyCategory && p.category !== q.category) return false;
    if (q.type === "income" && !opts.anyCategory && (p.incomeSource ?? "other") !== (q.incomeSource ?? "other")) return false;
    return withinWindow(p, q.date);
  });
  const score = (p: Transaction) =>
    Math.abs(diffDays(p.date, q.date)) * 1000 + (q.amount ? Math.min(999, Math.abs(p.amount - q.amount) / Math.max(1, q.amount) * 100) : 0);
  return out.sort((a, b) => score(a) - score(b));
}

/** いちばん近い予定（なければ null） */
export function findPlannedMatch(txs: Transaction[], q: MatchQuery): Transaction | null {
  return plannedCandidates(txs, q)[0] ?? null;
}

/** 予定と実績の差（実績 − 予定）。予定のない記録は null */
export function plannedDiff(t: Transaction): number | null {
  if (t.status !== "confirmed" || t.plannedAmount == null) return null;
  return t.amount - t.plannedAmount;
}

/** 予定から作った記録か（固定収支・サブスク・カレンダー） */
export function isScheduled(t: Transaction): boolean {
  return !!(t.fixedCostId || t.subscriptionId || t.calendarRuleId);
}

/**
 * 予定 p の実績として、別に記録した（手入力・CSV 取り込みの）記録の候補。近い順。
 * どの予定にもまとめていない確定済みの記録だけを対象にする。
 */
export function actualCandidates(txs: Transaction[], p: Transaction): Transaction[] {
  if (p.type !== "income" && p.type !== "expense") return [];
  const score = (a: Transaction) => Math.abs(diffDays(p.date, a.date)) * 1000 + Math.min(999, (Math.abs(a.amount - p.amount) / Math.max(1, p.amount)) * 100);
  return txs
    .filter((a) => {
      if (a.deletedAt !== null || a.status !== "confirmed" || a.type !== p.type || isScheduled(a) || a.plannedAmount != null) return false;
      if (p.type === "expense" && a.category !== p.category) return false;
      if (p.type === "income" && (a.incomeSource ?? "other") !== (p.incomeSource ?? "other")) return false;
      return withinWindow(p, a.date);
    })
    .sort((a, b) => score(a) - score(b));
}

/**
 * 予定日に自動で確定した記録のうち、新しく入力しようとしている収入・支出と同じものらしい記録。
 * 自動確定済みのものをもう一度手で入力すると二重計上になるので、入力画面で知らせる。
 */
export function findAutoConfirmedMatch(txs: Transaction[], q: MatchQuery): Transaction | null {
  if (q.type !== "income" && q.type !== "expense") return null;
  return (
    txs
      .filter((t) => {
        if (t.deletedAt !== null || t.status !== "confirmed" || !t.autoConfirmed || t.type !== q.type) return false;
        if (q.type === "expense" && t.category !== q.category) return false;
        if (q.type === "income" && (t.incomeSource ?? "other") !== (q.incomeSource ?? "other")) return false;
        return withinWindow(t, q.date);
      })
      .sort((a, b) => Math.abs(diffDays(a.date, q.date)) - Math.abs(diffDays(b.date, q.date)))[0] ?? null
  );
}

/**
 * 実績が別に記録されている（まだまとめていない）予定の ID。
 * カレンダー連携を始める前に手で入力した収入などが、予定と二重に見込まれないようにする。
 * 1つの実績は1つの予定にだけ当てる。
 */
export function plannedCoveredByActual(txs: Transaction[], planned: Transaction[]): Set<string> {
  const used = new Set<string>();
  const covered = new Set<string>();
  const sorted = [...planned].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const p of sorted) {
    const a = actualCandidates(txs, p).find((c) => !used.has(c.id));
    if (!a) continue;
    used.add(a.id);
    covered.add(p.id);
  }
  return covered;
}
