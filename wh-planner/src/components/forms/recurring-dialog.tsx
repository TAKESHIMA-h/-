"use client";

import * as React from "react";
import { toast } from "sonner";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { AccountSelect, ToggleRow } from "@/components/common/account-select";
import { EXPENSE_CATEGORY_LABELS, FREQUENCY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import {
  EXPENSE_CATEGORIES,
  INCOME_SOURCES,
  RECURRENCE_FREQUENCIES,
  type ExpenseCategory,
  type FixedCost,
  type IncomeSource,
  type IntervalUnit,
  type RecurrenceFrequency,
} from "@/lib/types";
import { normalizeRecurring } from "@/lib/defaults";
import { firstDayOf, formatDateJa, isValidISODate, lastDayOf, monthOf } from "@/lib/calc/dates";
import { nextRecurringDate, recurrenceText } from "@/lib/calc/schedule";
import { addFixedCost, deleteFixedCost, updateFixedCost, ValidationError, type FixedCostInput } from "@/lib/db/repo";
import { cn } from "@/lib/utils";

const DAY_BASED: RecurrenceFrequency[] = ["daily", "weekly"];

/** 固定収支（くり返す収入・支出）の追加・編集 */
export function RecurringDialog({
  open,
  item,
  defaultType = "expense",
  onClose,
}: {
  open: boolean;
  item: FixedCost | null;
  defaultType?: "income" | "expense";
  onClose: () => void;
}) {
  const ctx = useReadyData()!;
  const { today, data } = ctx;
  const main = data.accounts.find((a) => a.deletedAt === null && a.kind === "bank_main") ?? data.accounts.find((a) => a.deletedAt === null);
  const init = (): FixedCostInput => {
    if (item) {
      const n = normalizeRecurring(item);
      return {
        ...n,
        startDate: n.startDate ?? firstDayOf(n.startMonth),
        endDate: n.endDate ?? (n.endMonth ? lastDayOf(n.endMonth) : null),
      };
    }
    return {
      name: "",
      type: defaultType,
      category: "telecom",
      incomeSource: defaultType === "income" ? "other" : null,
      amount: 0,
      dayOfMonth: 25,
      accountId: main?.id ?? "",
      startMonth: monthOf(today),
      startDate: today,
      endMonth: null,
      endDate: null,
      active: true,
      frequency: "monthly",
      interval: 1,
      intervalUnit: "month",
      variable: false,
      autoConfirm: false,
      memo: "",
    };
  };
  const [form, setForm] = React.useState<FixedCostInput>(init);
  const [error, setError] = React.useState<string | null>(null);
  const set = (patch: Partial<FixedCostInput>) => setForm((f) => ({ ...f, ...patch }));
  const income = form.type === "income";
  const freq = form.frequency ?? "monthly";
  const unit: IntervalUnit = form.intervalUnit ?? "month";
  const dayBased = DAY_BASED.includes(freq) || (freq === "custom" && (unit === "day" || unit === "week"));

  const preview: FixedCost | null = (() => {
    if (!form.startDate || !isValidISODate(form.startDate) || form.amount <= 0) return null;
    return { ...form, id: "preview", createdAt: "", updatedAt: "", deletedAt: null, startMonth: monthOf(form.startDate) } as FixedCost;
  })();
  const next = preview ? nextRecurringDate(preview, today) : null;

  const save = async () => {
    setError(null);
    const input: FixedCostInput = {
      ...form,
      startMonth: form.startDate && isValidISODate(form.startDate) ? monthOf(form.startDate) : form.startMonth,
      endMonth: form.endDate && isValidISODate(form.endDate) ? monthOf(form.endDate) : null,
      interval: freq === "custom" ? form.interval : 1,
      intervalUnit: freq === "custom" ? unit : "month",
    };
    try {
      if (item) await updateFixedCost(item.id, input, today);
      else await addFixedCost(input, today);
      toast.success(item ? "固定収支を更新しました（今月以降の未確定の予定にも反映）" : "固定収支を追加しました");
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
          <DialogTitle>{item ? "固定収支を編集" : "固定収支を追加"}</DialogTitle>
          <DialogDescription>くり返しに合わせて予定の収入・支出を自動で登録します。確定するまで実績（貯金額）には入りません。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="bg-muted grid grid-cols-2 rounded-lg p-1" role="radiogroup" aria-label="収入か支出か">
            {(
              [
                ["expense", "支出", Minus],
                ["income", "収入", Plus],
              ] as const
            ).map(([t, label, Icon]) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={form.type === t}
                onClick={() => set({ type: t, incomeSource: t === "income" ? (form.incomeSource ?? "other") : null })}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium",
                  form.type === t ? "bg-primary text-primary-foreground font-semibold" : "text-muted-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <Field label="名前" htmlFor="rc-name">
            <Input id="rc-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={income ? "例：仕送り" : "例：スマホ代"} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={form.variable ? "金額（見込み）" : "金額"} htmlFor="rc-amount">
              <AmountInput id="rc-amount" value={form.amount || null} onChange={(v) => set({ amount: v ?? 0 })} />
            </Field>
            {income ? (
              <Field label="収入源" htmlFor="rc-src">
                <Select value={form.incomeSource ?? "other"} onValueChange={(v) => set({ incomeSource: v as IncomeSource })}>
                  <SelectTrigger id="rc-src">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INCOME_SOURCES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {INCOME_SOURCE_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <Field label="カテゴリー" htmlFor="rc-cat">
                <Select value={form.category} onValueChange={(v) => set({ category: v as ExpenseCategory })}>
                  <SelectTrigger id="rc-cat">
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
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="頻度" htmlFor="rc-freq">
              <Select value={freq} onValueChange={(v) => set({ frequency: v as RecurrenceFrequency, intervalUnit: v === "custom" ? unit : "month" })}>
                <SelectTrigger id="rc-freq">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RECURRENCE_FREQUENCIES.map((f) => (
                    <SelectItem key={f} value={f}>
                      {FREQUENCY_LABELS[f]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {!dayBased ? (
              <Field label={income ? "入金日" : "支払日"} htmlFor="rc-day" hint="月末を超える日は月末">
                <Input id="rc-day" type="number" min={1} max={31} inputMode="numeric" value={form.dayOfMonth} onChange={(e) => set({ dayOfMonth: Number(e.target.value) })} />
              </Field>
            ) : (
              <div />
            )}
          </div>
          {freq === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="間隔" htmlFor="rc-int">
                <Input id="rc-int" type="number" min={1} max={365} inputMode="numeric" value={form.interval ?? 1} onChange={(e) => set({ interval: Number(e.target.value) })} />
              </Field>
              <Field label="単位" htmlFor="rc-unit">
                <Select value={unit} onValueChange={(v) => set({ intervalUnit: v as IntervalUnit })}>
                  <SelectTrigger id="rc-unit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="day">日ごと</SelectItem>
                    <SelectItem value="week">週間ごと</SelectItem>
                    <SelectItem value="month">か月ごと</SelectItem>
                    <SelectItem value="year">年ごと</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="開始日" htmlFor="rc-start" hint={dayBased ? "この日からくり返します" : "この日以降の分から登録します"}>
              <Input id="rc-start" type="date" value={form.startDate ?? ""} onChange={(e) => set({ startDate: e.target.value || null })} />
            </Field>
            <Field label="終了日（任意）" htmlFor="rc-end" hint="例：渡航前に解約">
              <Input id="rc-end" type="date" value={form.endDate ?? ""} onChange={(e) => set({ endDate: e.target.value || null })} />
            </Field>
          </div>
          <Field label={income ? "受取口座" : "支払い方法"} htmlFor="rc-acc">
            <AccountSelect id="rc-acc" accounts={data.accounts} value={form.accountId} onChange={(v) => set({ accountId: v })} />
          </Field>
          <ToggleRow
            label="金額が毎回変わる（変動費）"
            hint="電気代など。予定額は見込みとして使い、実際の金額で確定します。"
            checked={!!form.variable}
            onChange={(v) => set({ variable: v, autoConfirm: v ? false : form.autoConfirm })}
          />
          <ToggleRow
            label="予定日に自動で確定する"
            hint="金額が決まっているもの（家賃・仕送りなど）向け。予定日が来たら予定額のまま実績に入れます。違っていたら後から直せます。"
            checked={!!form.autoConfirm}
            onChange={(v) => set({ autoConfirm: v })}
          />
          <ToggleRow label="有効" hint="オフにすると、今月以降の予定を作りません（確定済みの記録は残ります）。" checked={form.active} onChange={(v) => set({ active: v })} />
          <Field label="メモ（任意）" htmlFor="rc-memo">
            <Textarea id="rc-memo" rows={2} value={form.memo ?? ""} onChange={(e) => set({ memo: e.target.value })} maxLength={300} />
          </Field>
          {preview && (
            <p className="text-muted-foreground text-xs">
              {recurrenceText(preview)}・次回 {next ? formatDateJa(next, true) : "なし"}
            </p>
          )}
          {item && <p className="text-muted-foreground text-xs">変更は今月以降の未確定の予定に反映されます。確定済みの記録・過去の月の予定は変わりません。</p>}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {item ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await deleteFixedCost(item.id, today);
                toast("固定収支を削除しました（今月以降の未確定の予定も取り消し）");
                onClose();
              }}
            >
              <Trash2 aria-hidden />
              削除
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
