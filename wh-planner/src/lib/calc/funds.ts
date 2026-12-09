/**
 * 目的別資金。貯金額を目的ごとに「割り当てる」方式にし、割当の合計が貯金額を超えないようにする。
 * 同じお金を複数の目的に重複して数えることを防ぐ。
 */
import type { Fund } from "../types";

export interface FundLine {
  fund: Fund;
  /** 目標に対する割当の割合（目標0なら null） */
  progress: number | null;
  /** 目標までの残り */
  remaining: number;
}

export interface FundStatus {
  lines: FundLine[];
  allocatedTotal: number;
  /** 割り当てていない貯金（マイナスなら割当過多） */
  unallocated: number;
  overAllocated: number;
  targetTotal: number;
}

export function fundStatus(funds: Fund[], savings: number): FundStatus {
  const alive = funds.filter((f) => f.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder);
  const allocatedTotal = alive.reduce((s, f) => s + f.allocated, 0);
  return {
    lines: alive.map((fund) => ({
      fund,
      progress: fund.target > 0 ? fund.allocated / fund.target : null,
      remaining: Math.max(0, fund.target - fund.allocated),
    })),
    allocatedTotal,
    unallocated: savings - allocatedTotal,
    overAllocated: Math.max(0, allocatedTotal - savings),
    targetTotal: alive.reduce((s, f) => s + f.target, 0),
  };
}

/** fundId に割り当てられる上限（他の資金に割当済みの額を除いた貯金額） */
export function maxAllocatable(funds: Fund[], fundId: string, savings: number): number {
  const others = funds
    .filter((f) => f.deletedAt === null && f.id !== fundId)
    .reduce((s, f) => s + f.allocated, 0);
  return Math.max(0, savings - others);
}

export function validateAllocation(
  funds: Fund[],
  fundId: string,
  amount: number,
  savings: number,
): { ok: true } | { ok: false; max: number; message: string } {
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, max: 0, message: "0以上の金額を入力してください" };
  }
  const max = maxAllocatable(funds, fundId, savings);
  if (amount > max) {
    return {
      ok: false,
      max,
      message: `割り当てられるのは最大 ${max.toLocaleString("ja-JP")} 円です（他の目的に割当済みの分は重複して使えません）`,
    };
  }
  return { ok: true };
}
