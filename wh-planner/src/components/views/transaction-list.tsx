"use client";

import * as React from "react";
import { toast } from "sonner";
import { ArrowRightLeft, Scale, Trash2, Undo2, SkipForward } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { TransactionForm } from "@/components/forms/transaction-form";
import { cn } from "@/lib/utils";
import { yen } from "@/lib/format";
import { formatDateJa, weekdayJa } from "@/lib/calc/dates";
import { EXPENSE_CATEGORY_LABELS, INCOME_KIND_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { CATEGORY_ICONS, SOURCE_ICONS } from "@/lib/icons";
import { deleteTransaction, restoreTransaction, revertToPlanned } from "@/lib/db/repo";
import type { Account, Transaction } from "@/lib/types";

export function txTitle(t: Transaction, accounts: Account[]): string {
  const acc = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "（削除された口座）";
  switch (t.type) {
    case "income":
      return INCOME_SOURCE_LABELS[t.incomeSource ?? "other"];
    case "expense":
      return EXPENSE_CATEGORY_LABELS[t.category ?? "other"];
    case "transfer":
      return `${acc(t.accountId)} → ${acc(t.toAccountId)}`;
    case "adjustment":
      return "残高調整";
  }
}

function TxIcon({ t }: { t: Transaction }) {
  const Icon =
    t.type === "income"
      ? SOURCE_ICONS[t.incomeSource ?? "other"]
      : t.type === "expense"
        ? CATEGORY_ICONS[t.category ?? "other"]
        : t.type === "transfer"
          ? ArrowRightLeft
          : Scale;
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full",
        t.type === "income" ? "bg-positive-soft text-positive" : t.type === "expense" ? "bg-secondary text-foreground" : "bg-muted text-muted-foreground",
      )}
    >
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

export function TransactionList({
  items,
  compact = false,
  groupByDate = false,
  emptyText = "記録はまだありません。",
}: {
  items: Transaction[];
  compact?: boolean;
  groupByDate?: boolean;
  emptyText?: string;
}) {
  const ctx = useReadyData();
  const [editing, setEditing] = React.useState<Transaction | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<Transaction | null>(null);
  if (!ctx) return null;
  const { accounts } = ctx.data;
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";

  if (!items.length) return <p className="text-muted-foreground bg-card rounded-xl border p-6 text-center text-sm">{emptyText}</p>;

  const groups: { date: string; items: Transaction[] }[] = [];
  for (const t of items) {
    const g = groupByDate ? groups.find((x) => x.date === t.date) : groups[0];
    if (g) g.items.push(t);
    else groups.push({ date: t.date, items: [t] });
  }

  const doDelete = async (t: Transaction) => {
    await deleteTransaction(t.id);
    setConfirmDelete(null);
    setEditing(null);
    toast(t.status === "planned" ? "予定を取り消しました" : "削除しました", {
      action: { label: "元に戻す", onClick: () => restoreTransaction(t.id) },
    });
  };

  return (
    <>
      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g.date + g.items[0].id}>
            {groupByDate && (
              <div className="text-muted-foreground mb-1.5 flex justify-between px-1 text-xs">
                <span>
                  {formatDateJa(g.date)}（{weekdayJa(g.date)}）
                </span>
                <span className="num">
                  {(() => {
                    const net = g.items.filter((t) => t.status === "confirmed").reduce((s, t) => s + (t.type === "income" ? t.amount : t.type === "expense" ? -t.amount : 0), 0);
                    return net === 0 ? "" : `${net > 0 ? "+" : "−"}${yen(Math.abs(net))}`;
                  })()}
                </span>
              </div>
            )}
            <ul className="bg-card divide-y overflow-hidden rounded-xl border">
              {g.items.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => (t.type === "adjustment" ? setConfirmDelete(t) : setEditing(t))}
                    className="hover:bg-accent/60 flex w-full items-center gap-3 px-3 py-2.5 text-left"
                    data-testid="tx-row"
                  >
                    <TxIcon t={t} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{txTitle(t, accounts)}</span>
                        {t.status === "planned" && <Badge variant="warning">予定</Badge>}
                        {t.businessSource && <Badge variant="secondary">必要経費</Badge>}
                        {t.status === "confirmed" && t.fixedCostId && <Badge variant="outline">{t.type === "income" ? "固定収入" : "固定費"}</Badge>}
                        {t.status === "confirmed" && t.subscriptionId && <Badge variant="outline">サブスク</Badge>}
                        {t.status === "confirmed" && t.calendarRuleId && <Badge variant="outline">カレンダー</Badge>}
                        {t.status === "confirmed" && t.importKey && <Badge variant="outline">CSV</Badge>}
                      </div>
                      <div className="text-muted-foreground truncate text-xs">
                        {!groupByDate && `${formatDateJa(t.date)}・`}
                        {t.type !== "transfer" && accName(t.accountId)}
                        {t.type === "income" && t.incomeKind && `・${INCOME_KIND_LABELS[t.incomeKind]}`}
                        {t.hours ? `・${t.hours}時間` : ""}
                        {t.memo && (!compact || (t.memo !== txTitle(t, accounts) && (t.subscriptionId || t.calendarRuleId || t.fixedCostId))) ? `・${t.memo}` : ""}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "num shrink-0 text-sm font-semibold",
                        t.type === "income" ? "text-positive" : t.type === "expense" ? (t.status === "planned" ? "text-muted-foreground" : "") : "text-muted-foreground",
                      )}
                    >
                      {t.type === "income" ? "+" : t.type === "expense" ? "−" : t.type === "adjustment" ? (t.amount > 0 ? "+" : "−") : ""}
                      {yen(Math.abs(t.amount))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.status === "planned" ? (editing.type === "income" ? "予定収入を確定" : "予定支出を確定") : "取引を編集"}</DialogTitle>
            <DialogDescription>
              {editing?.status === "planned"
                ? `実際に${editing.type === "income" ? "受け取った" : "支払った"}金額・日付で確定してください。同じ記録を更新するため二重には計上されません。`
                : editing?.plannedAmount != null
                  ? `予定額は${yen(editing.plannedAmount)}でした。内容を変更すると、すべての集計に反映されます。`
                  : "内容を変更すると、すべての集計に反映されます。"}
            </DialogDescription>
          </DialogHeader>
          {editing && <TransactionForm key={editing.id} initial={editing} onSaved={() => setEditing(null)} />}
          {editing && (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              {(editing.fixedCostId || editing.subscriptionId || editing.calendarRuleId) && editing.status === "confirmed" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await revertToPlanned(editing.id);
                    setEditing(null);
                    toast("未確定の予定に戻しました");
                  }}
                >
                  <Undo2 aria-hidden />
                  予定に戻す
                </Button>
              )}
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(editing)}>
                {editing.status === "planned" ? <SkipForward aria-hidden /> : <Trash2 aria-hidden />}
                {editing.status === "planned" ? "この予定を取り消す" : "削除"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmDelete?.status === "planned" ? "この予定を取り消しますか？" : "この記録を削除しますか？"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete && `${formatDateJa(confirmDelete.date, true)} ${txTitle(confirmDelete, accounts)} ${yen(Math.abs(confirmDelete.amount))}`}
              {confirmDelete?.status === "planned" && "。取り消した予定は再作成されません（ほかの日・月の予定はそのまま）。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => confirmDelete && doDelete(confirmDelete)}>
              {confirmDelete?.status === "planned" ? "取り消す" : "削除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
