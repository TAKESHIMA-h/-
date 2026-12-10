"use client";

import * as React from "react";
import { toast } from "sonner";
import { Ban, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatTile } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { AccountSelect, ToggleRow } from "@/components/common/account-select";
import { TransactionList } from "@/components/views/transaction-list";
import { DAILY_BUDGET_LABELS, EXPENSE_CATEGORY_LABELS } from "@/lib/constants";
import { EXPENSE_CATEGORIES, type ExpenseCategory, type Subscription } from "@/lib/types";
import { addDays, diffDays, formatDateJa, monthOf, monthNumber } from "@/lib/calc/dates";
import { monthlyEquivalent, nextSubscriptionCharge, subscriptionCharges } from "@/lib/calc/schedule";
import {
  addSubscription,
  cancelSubscription,
  deleteSubscription,
  resumeSubscription,
  updateSubscription,
  ValidationError,
  type SubscriptionInput,
} from "@/lib/db/repo";
import { yen } from "@/lib/format";

export function SubscriptionsView() {
  const ctx = useReadyData();
  const [editing, setEditing] = React.useState<Subscription | "new" | null>(null);
  const [cancelling, setCancelling] = React.useState<Subscription | null>(null);
  if (!ctx) return null;
  const { data, today } = ctx;
  const month = monthOf(today);
  const subs = data.subscriptions.filter((s) => s.deletedAt === null);
  const active = subs.filter((s) => s.status === "active");
  const cancelled = subs.filter((s) => s.status === "cancelled");
  const accName = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? "";

  const monthlyTotal = active.filter((s) => s.billing === "monthly").reduce((t, s) => t + s.price, 0);
  const yearlyPlans = active.filter((s) => s.billing === "yearly");
  const annualTotal = active.reduce((t, s) => t + (s.billing === "monthly" ? s.price * 12 : s.price), 0);
  const equivalentTotal = active.reduce((t, s) => t + monthlyEquivalent(s), 0);
  // 今月の引き落とし（確定済み・予定）
  const thisMonth = data.transactions.filter((t) => t.deletedAt === null && t.subscriptionId && monthOf(t.date) === month);
  const thisMonthTotal = thisMonth.reduce((t, x) => t + x.amount, 0);
  const nextOf = (s: Subscription) => nextSubscriptionCharge(s, today);
  const upcoming = active
    .map((s) => ({ s, next: nextOf(s) }))
    .filter((x) => x.next)
    .sort((a, b) => a.next!.localeCompare(b.next!));
  const nextCharge = upcoming[0];
  const history = data.transactions
    .filter((t) => t.deletedAt === null && t.subscriptionId && t.status === "confirmed")
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);

  return (
    <div>
      <PageHeader
        title="サブスクリプション"
        description="登録すると、更新日に合わせて引き落としの予定を自動で登録します。解約すると、それ以降の予定は作りません。"
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus aria-hidden />
            追加
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="月額プランの合計" value={yen(monthlyTotal)} sub={`${active.filter((s) => s.billing === "monthly").length}件・毎月の引き落とし`} testId="sub-monthly" />
        <StatTile label="年間の合計" value={yen(annualTotal)} sub={`年額プラン ${yearlyPlans.length}件を含む`} />
        <StatTile label={`今月（${monthNumber(month)}月）の引き落とし`} value={yen(thisMonthTotal)} sub={`${thisMonth.length}件（予定を含む）`} />
        <StatTile
          label="次の引き落とし"
          value={nextCharge ? yen(nextCharge.s.price) : "なし"}
          sub={nextCharge ? `${formatDateJa(nextCharge.next!)}・${nextCharge.s.name}` : undefined}
        />
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        月額換算の合計（参考）：<span className="num">{yen(equivalentTotal)}</span>／月。年額プランは月割りした参考値で、実際の引き落としは年1回です。
      </p>

      <SectionTitle>契約中</SectionTitle>
      <Card className="py-2">
        <CardContent className="divide-y px-3">
          {active.length === 0 && <p className="text-muted-foreground py-4 text-center text-sm">契約中のサブスクはありません。「追加」から登録してください。</p>}
          {upcoming.concat(active.filter((s) => !nextOf(s)).map((s) => ({ s, next: null }))).map(({ s, next }) => {
            const days = next ? diffDays(today, next) : null;
            return (
              <div key={s.id} className="flex items-center gap-3 py-2.5" data-testid="sub-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {s.name}
                    <Badge variant="outline">{s.budgetMode === "social" ? `${DAILY_BUDGET_LABELS.social}に含む` : "固定費"}</Badge>
                    {!s.autoRenew && <Badge variant="secondary">自動更新なし</Badge>}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {next ? `次回 ${formatDateJa(next)}（${days === 0 ? "今日" : `あと${days}日`}）` : "これ以降の引き落としなし"}・{accName(s.accountId)}
                    {s.billing === "yearly" && `・月額換算 ${yen(monthlyEquivalent(s))}`}
                  </div>
                </div>
                <span className="num shrink-0 text-right text-sm font-semibold">
                  {yen(s.price)}
                  <span className="text-muted-foreground block text-[11px] font-normal">{s.billing === "yearly" ? "／年" : "／月"}</span>
                </span>
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing(s)} aria-label={`${s.name}を編集`}>
                  <Pencil aria-hidden />
                </Button>
                <Button variant="ghost" size="icon-sm" onClick={() => setCancelling(s)} aria-label={`${s.name}を解約`}>
                  <Ban aria-hidden />
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>

      {cancelled.length > 0 && (
        <>
          <SectionTitle>解約済み</SectionTitle>
          <Card className="py-2">
            <CardContent className="divide-y px-3">
              {cancelled.map((s) => (
                <div key={s.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="text-muted-foreground text-xs">
                      {s.cancelledAt ? `${formatDateJa(s.cancelledAt, true)}に解約` : "解約済み"}・{yen(s.price)}
                      {s.billing === "yearly" ? "／年" : "／月"}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      // 元の更新日のサイクルで、明日以降の最初の日を次回更新日にする
                      const tomorrow = addDays(today, 1);
                      const next =
                        subscriptionCharges({ ...s, status: "active", cancelledAt: null, autoRenew: true }, tomorrow, addDays(today, 400))[0]?.date ?? tomorrow;
                      await resumeSubscription(s.id, next, today);
                      toast.success(`${s.name}を再開しました（次回 ${formatDateJa(next)}）。違う場合は編集してください`);
                    }}
                  >
                    <RotateCcw aria-hidden />
                    再開
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}

      <SectionTitle>これまでの支払い</SectionTitle>
      <TransactionList items={history} emptyText="サブスクの支払いの記録はまだありません。" />

      <SubscriptionDialog
        key={editing === null ? "closed" : editing === "new" ? "new" : editing.id}
        open={editing !== null}
        sub={editing === "new" ? null : editing}
        onClose={() => setEditing(null)}
      />
      <CancelDialog key={cancelling?.id ?? "none"} sub={cancelling} onClose={() => setCancelling(null)} />
    </div>
  );
}

function SubscriptionDialog({ open, sub, onClose }: { open: boolean; sub: Subscription | null; onClose: () => void }) {
  const { data, today } = useReadyData()!;
  const main = data.accounts.find((a) => a.deletedAt === null && a.kind === "bank_main") ?? data.accounts.find((a) => a.deletedAt === null);
  const [form, setForm] = React.useState<SubscriptionInput>(
    sub ?? {
      name: "",
      price: 0,
      billing: "monthly",
      startDate: today,
      nextRenewalDate: addDays(today, 1),
      accountId: main?.id ?? "",
      category: "subscription",
      autoRenew: true,
      budgetMode: "social",
      autoConfirm: true,
      memo: "",
    },
  );
  const [error, setError] = React.useState<string | null>(null);
  const set = (p: Partial<SubscriptionInput>) => setForm((f) => ({ ...f, ...p }));
  const preview = subscriptionCharges(
    { ...form, id: "p", createdAt: "", updatedAt: "", deletedAt: null, status: "active", cancelledAt: null },
    today,
    addDays(today, 400),
  ).slice(0, 3);

  const save = async () => {
    setError(null);
    try {
      if (sub) await updateSubscription(sub.id, form, today);
      else await addSubscription(form, today);
      toast.success(sub ? "サブスクを更新しました" : "サブスクを追加しました。更新日に引き落としの予定を登録します");
      onClose();
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : "保存できませんでした");
      if (!(e instanceof ValidationError)) console.error(e);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{sub ? "サブスクを編集" : "サブスクを追加"}</DialogTitle>
          <DialogDescription>次回更新日から、引き落としの予定を自動で登録します。それより前の支払いは登録しません。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="サービス名" htmlFor="sb-name">
            <Input id="sb-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="例：動画配信サービス" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="料金（1回の引き落とし額）" htmlFor="sb-price">
              <AmountInput id="sb-price" value={form.price || null} onChange={(v) => set({ price: v ?? 0 })} />
            </Field>
            <Field label="支払いサイクル" htmlFor="sb-billing">
              <Select value={form.billing} onValueChange={(v) => set({ billing: v as SubscriptionInput["billing"] })}>
                <SelectTrigger id="sb-billing">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">月額</SelectItem>
                  <SelectItem value="yearly">年額</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          {form.billing === "yearly" && form.price > 0 && (
            <p className="text-muted-foreground -mt-1 text-xs">月額換算 {yen(monthlyEquivalent(form))}（参考）。実際の引き落としは年1回 {yen(form.price)} です。</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="契約開始日" htmlFor="sb-start">
              <Input id="sb-start" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </Field>
            <Field label="次回更新日" htmlFor="sb-next">
              <Input id="sb-next" type="date" value={form.nextRenewalDate} onChange={(e) => set({ nextRenewalDate: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="支払い方法" htmlFor="sb-acc">
              <AccountSelect id="sb-acc" accounts={data.accounts} value={form.accountId} onChange={(v) => set({ accountId: v })} />
            </Field>
            <Field label="カテゴリー" htmlFor="sb-cat">
              <Select value={form.category} onValueChange={(v) => set({ category: v as ExpenseCategory })}>
                <SelectTrigger id="sb-cat">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {EXPENSE_CATEGORY_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="予算での扱い" htmlFor="sb-budget">
            <Select value={form.budgetMode} onValueChange={(v) => set({ budgetMode: v as SubscriptionInput["budgetMode"] })}>
              <SelectTrigger id="sb-budget">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="social">{DAILY_BUDGET_LABELS.social}の予算に含める</SelectItem>
                <SelectItem value="fixed">別の固定費として扱う</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ToggleRow label="自動更新" hint="オフにすると、次回更新日より後の引き落としは作りません。" checked={form.autoRenew} onChange={(v) => set({ autoRenew: v })} />
          <ToggleRow label="更新日に自動で確定する" hint="引き落とし日が来たら料金どおり実績に入れます。" checked={form.autoConfirm} onChange={(v) => set({ autoConfirm: v })} />
          <Field label="メモ（任意）" htmlFor="sb-memo">
            <Textarea id="sb-memo" rows={2} value={form.memo} onChange={(e) => set({ memo: e.target.value })} maxLength={300} />
          </Field>
          {preview.length > 0 && (
            <p className="text-muted-foreground text-xs">引き落としの予定：{preview.map((o) => formatDateJa(o.date, true)).join("、")}…</p>
          )}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {sub ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await deleteSubscription(sub.id, today);
                toast("一覧から削除しました（これまでの支払いの記録は残ります）");
                onClose();
              }}
            >
              <Trash2 aria-hidden />
              一覧から削除
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={save}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ sub, onClose }: { sub: Subscription | null; onClose: () => void }) {
  const { today } = useReadyData()!;
  const [date, setDate] = React.useState(today);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Dialog open={!!sub} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{sub?.name}を解約</DialogTitle>
          <DialogDescription>解約日以降の引き落としの予定を取り消します。これまでの支払いの記録は残ります。</DialogDescription>
        </DialogHeader>
        <Field label="解約日" htmlFor="sb-cancel">
          <Input id="sb-cancel" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            キャンセル
          </Button>
          <Button
            variant="destructive"
            onClick={async () => {
              try {
                await cancelSubscription(sub!.id, date, today);
                toast.success(`${sub!.name}を解約済みにしました`);
                onClose();
              } catch (e) {
                setError(e instanceof ValidationError ? e.message : "保存できませんでした");
              }
            }}
          >
            解約する
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
