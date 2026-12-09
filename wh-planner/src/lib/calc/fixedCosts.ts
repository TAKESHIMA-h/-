/**
 * 固定費の予定支出の自動登録。
 *
 * - 固定費1件・1か月につき予定支出を1件だけ作る。ID を `fx-{固定費ID}-{YYYY-MM}` に固定するので、
 *   何度実行しても（将来、複数端末で同期しても）重複しない。
 * - 予定支出を「支払済み」にするときは同じレコードを confirmed に更新する → 二重計上されない。
 * - 予定支出を削除（スキップ）した場合は論理削除の記録が残るため、再生成されない。
 */
import type { FixedCost, MonthKey, Transaction } from "../types";
import { dateInMonth, monthRange } from "./dates";

export function plannedId(fixedCostId: string, month: MonthKey): string {
  return `fx-${fixedCostId}-${month}`;
}

/** 固定費がその月に有効か */
export function isFixedCostActiveIn(fc: FixedCost, month: MonthKey): boolean {
  if (fc.deletedAt !== null || !fc.active) return false;
  if (month < fc.startMonth) return false;
  if (fc.endMonth && month > fc.endMonth) return false;
  return true;
}

export function buildPlannedTx(fc: FixedCost, month: MonthKey, now: string): Transaction {
  return {
    id: plannedId(fc.id, month),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    type: "expense",
    status: "planned",
    date: dateInMonth(month, fc.dayOfMonth),
    amount: fc.amount,
    accountId: fc.accountId,
    toAccountId: null,
    incomeSource: null,
    incomeKind: null,
    hours: null,
    withheld: null,
    category: fc.category,
    businessSource: null,
    fixedCostId: fc.id,
    period: month,
    memo: fc.name,
  };
}

/**
 * upToMonth までに不足している予定支出を返す（既存のものは、削除済みも含めて作らない）。
 * 過去の月を大量に作らないよう、fromMonth より前は対象外。
 */
export function missingPlannedTx(
  fixedCosts: FixedCost[],
  existingIds: Set<string>,
  fromMonth: MonthKey,
  upToMonth: MonthKey,
  now: string,
): Transaction[] {
  const out: Transaction[] = [];
  for (const fc of fixedCosts) {
    const start = fc.startMonth > fromMonth ? fc.startMonth : fromMonth;
    for (const m of monthRange(start, upToMonth)) {
      if (!isFixedCostActiveIn(fc, m)) continue;
      const id = plannedId(fc.id, m);
      if (existingIds.has(id)) continue;
      out.push(buildPlannedTx(fc, m, now));
    }
  }
  return out;
}

/**
 * 固定費の内容を変更したときに、まだ確定していない予定支出（fromMonth 以降）へ反映する更新内容。
 */
export function plannedUpdatesForFixedCost(
  fc: FixedCost,
  txs: Transaction[],
  fromMonth: MonthKey,
  now: string,
): Transaction[] {
  const out: Transaction[] = [];
  for (const t of txs) {
    if (t.fixedCostId !== fc.id || t.status !== "planned" || t.deletedAt !== null) continue;
    if (!t.period || t.period < fromMonth) continue;
    if (!isFixedCostActiveIn(fc, t.period)) {
      out.push({ ...t, deletedAt: now, updatedAt: now });
      continue;
    }
    out.push({
      ...t,
      amount: fc.amount,
      date: dateInMonth(t.period, fc.dayOfMonth),
      accountId: fc.accountId,
      category: fc.category,
      memo: fc.name,
      updatedAt: now,
    });
  }
  return out;
}

/**
 * 新しく入力した支出が、同じ月・同じカテゴリーの未払い予定支出に当たるかを探す。
 * 見つかった場合、新規登録ではなく予定支出を確定に切り替えることで二重計上を防ぐ。
 */
export function findMatchingPlanned(
  txs: Transaction[],
  category: string | null,
  date: string,
): Transaction | null {
  if (!category) return null;
  const month = date.slice(0, 7);
  return (
    txs.find(
      (t) =>
        t.deletedAt === null &&
        t.status === "planned" &&
        t.category === category &&
        t.period === month,
    ) ?? null
  );
}
