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
