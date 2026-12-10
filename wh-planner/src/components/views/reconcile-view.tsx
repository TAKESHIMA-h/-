"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight, Link2, Pencil, X } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { TransactionForm } from "@/components/forms/transaction-form";
import { TransactionList, txTitle } from "@/components/views/transaction-list";
import { addDays, addMonths, formatDateJa, formatMonthJa, monthOf, weekdayJa } from "@/lib/calc/dates";
import { actualCandidates, isScheduled } from "@/lib/calc/match";
import { confirmPlanned, deleteTransaction, mergeIntoPlanned, restoreTransaction, updatePlanned, ValidationError } from "@/lib/db/repo";
import { signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Transaction } from "@/lib/types";

const sourceLabel = (t: Transaction) => (t.calendarRuleId ? "カレンダー" : t.subscriptionId ? "サブスク" : t.fixedCostId ? "固定収支" : "");

export function ReconcileView() {
  const ctx = useReadyData();
  const [month, setMonth] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<Transaction | null>(null);
  const [editingPlan, setEditingPlan] = React.useState<Transaction | null>(null);
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const m = month ?? monthOf(today);
  const txs = data.transactions;
  const pending = s.pending;
  const name = (t: Transaction) => t.memo || txTitle(t, data.accounts);

  // 選んだ月の予定から作った記録（予定・確定・取り消し）
  const scheduled = txs
    .filter((t) => isScheduled(t) && !t.mergedInto && monthOf(t.plannedDate ?? t.date) === m)
    .sort((a, b) => (a.plannedDate ?? a.date).localeCompare(b.plannedDate ?? b.date));
  const alive = scheduled.filter((t) => t.deletedAt === null);
  const sum = (list: Transaction[], f: (t: Transaction) => number) => list.reduce((x, t) => x + f(t), 0);
  const planIncome = sum(alive.filter((t) => t.type === "income"), (t) => t.plannedAmount ?? t.amount);
  const planExpense = sum(alive.filter((t) => t.type === "expense"), (t) => t.plannedAmount ?? t.amount);
  const confirmedIn = (type: Transaction["type"]) => txs.filter((t) => t.deletedAt === null && t.status === "confirmed" && t.type === type && monthOf(t.date) === m);
  const actualIncome = sum(confirmedIn("income"), (t) => t.amount);
  const actualExpense = sum(confirmedIn("expense"), (t) => t.amount);
  const unplannedIncome = confirmedIn("income").filter((t) => !isScheduled(t));
  const unplannedExpense = confirmedIn("expense").filter((t) => !isScheduled(t));
  const upcoming = txs
    .filter((t) => t.deletedAt === null && t.status === "planned" && t.date > today && t.date <= addDays(today, 14))
    .sort((a, b) => a.date.localeCompare(b.date));

  const quickConfirm = async (t: Transaction) => {
    await confirmPlanned(t.id);
    toast.success(`「${name(t)}」を予定どおり${yen(t.amount)}で確定しました`);
  };
  const skip = async (t: Transaction) => {
    await deleteTransaction(t.id);
    toast(`「${name(t)}」の予定を取り消しました`, { action: { label: "元に戻す", onClick: () => restoreTransaction(t.id) } });
  };
  const merge = async (p: Transaction, a: Transaction) => {
    try {
      await mergeIntoPlanned(p.id, a.id);
      toast.success(`「${name(p)}」を${formatDateJa(a.date)}の記録（${yen(a.amount)}）で確定しました`);
    } catch (e) {
      toast.error(e instanceof ValidationError ? e.message : "照合できませんでした");
    }
  };

  return (
    <div>
      <PageHeader
        title="予定と実績の照合"
        description="予定日が来た予定を確認して、実際の金額で確定します。予定と、手入力・CSVで取り込んだ記録が同じものなら1件にまとめます（二重計上しません）。"
      />

      <Card className={cn(pending.length > 0 && "border-warning/50")} id="pending">
        <CardHeader>
          <CardTitle className={cn(pending.length > 0 && "text-warning")}>確認待ち {pending.length > 0 ? `${pending.length}件` : ""}</CardTitle>
          <CardDescription>
            {pending.length
              ? "予定日が来たのに確定していない予定です。確定するまで実績（貯金額）には入りません。"
              : "確認待ちの予定はありません。"}
          </CardDescription>
        </CardHeader>
        {pending.length > 0 && (
          <CardContent className="space-y-2">
            {pending.map((p) => {
              const cands = actualCandidates(txs, p).slice(0, 2);
              return (
                <div key={p.id} className="rounded-xl border p-3" data-testid="pending-row">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                        {name(p)}
                        <Badge variant="outline">{sourceLabel(p)}</Badge>
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {formatDateJa(p.date, true)}（{weekdayJa(p.date)}）・予定 {p.type === "income" ? "収入" : "支出"}
                      </div>
                    </div>
                    <span className={cn("num shrink-0 text-sm font-semibold", p.type === "income" && "text-positive")}>
                      {p.type === "income" ? "+" : "−"}
                      {yen(p.amount)}
                    </span>
                  </div>
                  {cands.map((a) => (
                    <div key={a.id} className="bg-info-soft mt-2 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs">
                      <Link2 className="text-ink size-3.5" aria-hidden />
                      <span className="flex-1">
                        {formatDateJa(a.date)}に{a.importKey ? "取り込んだ" : "記録した"}「{a.memo || txTitle(a, data.accounts)}」{yen(a.amount)}と同じものですか？
                      </span>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => merge(p, a)}>
                        まとめて確定
                      </Button>
                    </div>
                  ))}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => quickConfirm(p)}>
                      <Check aria-hidden />
                      予定どおり確定
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirming(p)}>
                      <Pencil aria-hidden />
                      金額を直して確定
                    </Button>
                    <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => skip(p)}>
                      <X aria-hidden />
                      {p.type === "income" ? "受け取らなかった" : "支払わなかった"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        )}
      </Card>

      <div className="mt-8 mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <span className="bg-primary h-4 w-1.5 shrink-0" aria-hidden />
          月ごとの予定と実績
        </h2>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => setMonth(addMonths(m, -1))} aria-label="前の月">
            <ChevronLeft aria-hidden />
          </Button>
          <span className="num w-24 text-center text-sm font-medium">{formatMonthJa(m)}</span>
          <Button variant="ghost" size="icon-sm" onClick={() => setMonth(addMonths(m, 1))} aria-label="次の月">
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="予定の収入" value={yen(planIncome)} sub="固定収支・カレンダー" />
        <StatTile label="実績の収入" value={yen(actualIncome)} sub={unplannedIncome.length ? `予定外 ${yen(sum(unplannedIncome, (t) => t.amount))} を含む` : "確定済み"} tone="positive" />
        <StatTile label="予定の支出" value={yen(planExpense)} sub="固定収支・サブスク・カレンダー" />
        <StatTile label="実績の支出" value={yen(actualExpense)} sub={`予定外（日々の支出など） ${yen(sum(unplannedExpense, (t) => t.amount))} を含む`} />
      </div>

      <Card className="mt-3 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="hidden sm:table-cell">予定日</TableHead>
              <TableHead>内容</TableHead>
              <TableHead className="text-right">予定</TableHead>
              <TableHead className="text-right">実績</TableHead>
              <TableHead className="hidden text-right sm:table-cell">差</TableHead>
              <TableHead className="text-right">状態</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {scheduled.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground py-6 text-center text-sm whitespace-normal">
                  この月の予定はありません
                </TableCell>
              </TableRow>
            )}
            {scheduled.map((t) => {
              const planned = t.plannedAmount ?? t.amount;
              const done = t.deletedAt === null && t.status === "confirmed";
              const diff = done ? t.amount - planned : null;
              const sign = t.type === "income" ? 1 : -1;
              return (
                <TableRow key={t.id} className={cn(t.deletedAt !== null && "text-muted-foreground")}>
                  <TableCell className="num hidden text-xs whitespace-nowrap sm:table-cell">{formatDateJa(t.plannedDate ?? t.date)}</TableCell>
                  <TableCell className="max-w-[8.5rem] text-xs sm:max-w-none sm:text-sm">
                    <span className="block truncate sm:inline">{name(t)}</span>
                    <span className="text-muted-foreground num block text-[11px] sm:hidden">{formatDateJa(t.plannedDate ?? t.date)}</span>
                    <span className="text-muted-foreground ml-1 hidden text-[11px] sm:inline">{sourceLabel(t)}</span>
                  </TableCell>
                  <TableCell className={cn("num text-right text-xs sm:text-sm", t.deletedAt !== null && "line-through")}>
                    {t.type === "income" ? "+" : "−"}
                    {yen(planned)}
                  </TableCell>
                  <TableCell className="num text-right text-xs sm:text-sm">{done ? `${t.type === "income" ? "+" : "−"}${yen(t.amount)}` : "—"}</TableCell>
                  <TableCell className={cn("num hidden text-right text-xs sm:table-cell", diff && diff * sign > 0 ? "text-positive" : diff ? "text-warning" : "text-muted-foreground")}>
                    {diff === null ? "" : diff === 0 ? "±0" : signedYen(diff)}
                  </TableCell>
                  <TableCell className="text-right">
                    {t.deletedAt !== null ? (
                      <Badge variant="secondary">取り消し</Badge>
                    ) : t.status === "planned" ? (
                      <button type="button" onClick={() => (t.date <= today ? setConfirming(t) : setEditingPlan(t))} className="inline-flex">
                        <Badge variant="warning">{t.date <= today ? "確認待ち" : "予定"}</Badge>
                      </button>
                    ) : (
                      <Badge variant="outline">{t.autoConfirmed ? "自動確定" : "確定"}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
      <p className="text-muted-foreground mt-2 text-xs">
        「予定」をタップすると、確定する前に予定額や日付を直せます（電気代の見込みなど）。直した予定は、元の設定を変えても上書きされません。
      </p>

      {unplannedIncome.length > 0 && (
        <>
          <SectionTitle>予定外の収入（{formatMonthJa(m)}）</SectionTitle>
          <TransactionList items={unplannedIncome} compact />
        </>
      )}

      <SectionTitle>これから2週間の予定</SectionTitle>
      <TransactionList items={upcoming} emptyText="2週間以内の予定はありません。" />
      <p className="text-muted-foreground mt-2 text-xs">
        予定は
        <Link className="link" href="/recurring/">
          固定収支
        </Link>
        ・
        <Link className="link" href="/subscriptions/">
          サブスク
        </Link>
        ・
        <Link className="link" href="/calendar/">
          Googleカレンダー
        </Link>
        から自動で作られます。
      </p>

      <Dialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirming?.type === "income" ? "予定収入を確定" : "予定支出を確定"}</DialogTitle>
            <DialogDescription>実際の金額・日付で確定してください。同じ記録を更新するため二重には計上されません。</DialogDescription>
          </DialogHeader>
          {confirming && <TransactionForm key={confirming.id} initial={confirming} onSaved={() => setConfirming(null)} />}
        </DialogContent>
      </Dialog>

      <PlannedEditDialog key={editingPlan?.id ?? "none"} tx={editingPlan} onClose={() => setEditingPlan(null)} />
    </div>
  );
}

/** 予定のまま金額・日付を直す */
function PlannedEditDialog({ tx, onClose }: { tx: Transaction | null; onClose: () => void }) {
  const [amount, setAmount] = React.useState<number | null>(tx?.amount ?? null);
  const [date, setDate] = React.useState(tx?.date ?? "");
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Dialog open={!!tx} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>予定を変更</DialogTitle>
          <DialogDescription>{tx?.memo}の予定額・予定日を直します。まだ確定はしません。</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="予定額" htmlFor="pl-amount">
            <AmountInput id="pl-amount" value={amount} onChange={setAmount} />
          </Field>
          <Field label="予定日" htmlFor="pl-date">
            <Input id="pl-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            className="text-destructive"
            onClick={async () => {
              await deleteTransaction(tx!.id);
              toast("予定を取り消しました", { action: { label: "元に戻す", onClick: () => restoreTransaction(tx!.id) } });
              onClose();
            }}
          >
            この予定を取り消す
          </Button>
          <Button
            onClick={async () => {
              try {
                await updatePlanned(tx!.id, { amount: amount ?? 0, date });
                toast.success("予定を変更しました");
                onClose();
              } catch (e) {
                setError(e instanceof ValidationError ? e.message : "保存できませんでした");
              }
            }}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
