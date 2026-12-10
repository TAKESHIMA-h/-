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
import { DEFAULT_KIND_BY_SOURCE, EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { EXPENSE_CATEGORIES, INCOME_SOURCES, type CalendarAmountMode, type CalendarRule, type ExpenseCategory, type IncomeSource, type PaydaySetting } from "@/lib/types";
import { eventAmount, eventWorkDate, payDateFor, ruleMatches } from "@/lib/calc/schedule";
import { formatDateJa } from "@/lib/calc/dates";
import { addCalendarRule, deleteCalendarRule, updateCalendarRule, ValidationError, type CalendarRuleInput } from "@/lib/db/repo";
import { yen } from "@/lib/format";
import { cn } from "@/lib/utils";

/** 長い選択肢を枠内で「…」にする */
const TRUNCATE = "min-w-0 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate";

export const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"];

/** 予定名ルールの追加・編集 */
export function CalendarRuleDialog({
  open,
  rule,
  preset,
  onClose,
}: {
  open: boolean;
  rule: CalendarRule | null;
  /** 新しく作るときの初期値（予定名から作るときなど） */
  preset?: Partial<CalendarRuleInput>;
  onClose: () => void;
}) {
  const { data, today } = useReadyData()!;
  const rules = data.calendarRules.filter((r) => r.deletedAt === null);
  const init = (): CalendarRuleInput => {
    if (rule) {
      const rest: Partial<CalendarRule> = { ...rule };
      for (const k of ["id", "createdAt", "updatedAt", "deletedAt", "autoConfirmFrom"] as const) delete rest[k];
      return rest as CalendarRuleInput;
    }
    return {
      name: "",
      calendarIds: [],
      pattern: "",
      match: "partial",
      type: "expense",
      incomeSource: null,
      incomeKind: null,
      category: "social",
      amountMode: "fixed",
      fixedAmount: 0,
      hourlyRate: 0,
      unpaidBreakMinutes: 0,
      allDayHours: 8,
      payday: { mode: "same_day" },
      accountId: null,
      enabled: true,
      priority: (rules.reduce((m, r) => Math.max(m, r.priority), 0) || 0) + 10,
      autoConfirm: false,
      memo: "",
      ...preset,
    };
  };
  const [form, setForm] = React.useState<CalendarRuleInput>(init);
  const [error, setError] = React.useState<string | null>(null);
  const set = (patch: Partial<CalendarRuleInput>) => setForm((f) => ({ ...f, ...patch }));
  const income = form.type === "income";
  const calendars = data.settings.google.calendars;
  const pd = form.payday;

  // この設定で当たる予定（例を3件）
  const draft: CalendarRule = { ...form, id: rule?.id ?? "draft", createdAt: "", updatedAt: "", deletedAt: null, enabled: true };
  const selected = new Set(calendars.filter((c) => c.selected).map((c) => c.id));
  const hits = form.pattern.trim()
    ? data.calendarEvents.filter((e) => selected.has(e.calendarId) && ruleMatches(draft, e)).sort((a, b) => a.startDate.localeCompare(b.startDate))
    : [];
  const upcomingHits = hits.filter((e) => e.startDate >= today);
  const sample = (upcomingHits.length ? upcomingHits : hits.slice(-3)).slice(0, 3);
  const overlap = form.pattern.trim()
    ? rules.filter((r) => r.id !== rule?.id && r.enabled && hits.some((e) => ruleMatches(r, e)))
    : [];

  const save = async () => {
    setError(null);
    try {
      if (rule) await updateCalendarRule(rule.id, form, today);
      else await addCalendarRule(form, today);
      toast.success(rule ? "ルールを更新しました" : "ルールを追加しました");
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
          <DialogTitle>{rule ? "予定名ルールを編集" : "予定名ルールを追加"}</DialogTitle>
          <DialogDescription>カレンダーの予定名にキーワードが入っていたら、その日の収入・支出の予定を自動で作ります。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="bg-muted grid grid-cols-2 rounded-lg p-1" role="radiogroup" aria-label="収入か支出か">
            {(
              [
                ["expense", "支出", Minus],
                ["income", "収入（勤務など）", Plus],
              ] as const
            ).map(([t, label, Icon]) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={form.type === t}
                onClick={() =>
                  set(
                    t === "income"
                      ? { type: t, incomeSource: form.incomeSource ?? "other", category: null }
                      : { type: t, category: form.category ?? "social", incomeSource: null, amountMode: form.amountMode === "hourly" ? "fixed" : form.amountMode },
                  )
                }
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
          <div className="grid grid-cols-2 gap-3">
            <Field label="ルール名" htmlFor="cr-name">
              <Input id="cr-name" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={income ? "例：漁港" : "例：飲み会"} />
            </Field>
            {income ? (
              <Field label="収入源" htmlFor="cr-src">
                <Select value={form.incomeSource ?? "other"} onValueChange={(v) => set({ incomeSource: v as IncomeSource, incomeKind: DEFAULT_KIND_BY_SOURCE[v as IncomeSource] })}>
                  <SelectTrigger id="cr-src" className={TRUNCATE}>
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
              <Field label="カテゴリー" htmlFor="cr-cat">
                <Select value={form.category ?? "other"} onValueChange={(v) => set({ category: v as ExpenseCategory })}>
                  <SelectTrigger id="cr-cat" className={TRUNCATE}>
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
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label="予定名のキーワード" htmlFor="cr-pat" hint="大文字・小文字、全角・半角の違いは区別しません">
              <Input id="cr-pat" value={form.pattern} onChange={(e) => set({ pattern: e.target.value })} placeholder="例：漁港" />
            </Field>
            <Field label="一致のしかた" htmlFor="cr-match">
              <Select value={form.match} onValueChange={(v) => set({ match: v as "exact" | "partial" })}>
                <SelectTrigger id="cr-match" className="w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="partial">含む</SelectItem>
                  <SelectItem value="exact">完全に一致</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          {calendars.length > 1 && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1 text-sm font-medium">対象のカレンダー</legend>
              <p className="text-muted-foreground -mt-1 text-xs">どれも選ばなければ、連携中のすべてのカレンダーが対象です。</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {calendars
                  .filter((c) => c.selected || form.calendarIds.includes(c.id))
                  .map((c) => (
                    <label key={c.id} className="flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        className="accent-primary size-4"
                        checked={form.calendarIds.includes(c.id)}
                        onChange={(e) => set({ calendarIds: e.target.checked ? [...form.calendarIds, c.id] : form.calendarIds.filter((x) => x !== c.id) })}
                      />
                      {c.summary}
                    </label>
                  ))}
              </div>
            </fieldset>
          )}

          <Field label="金額の決め方" htmlFor="cr-mode">
            <Select value={form.amountMode} onValueChange={(v) => set({ amountMode: v as CalendarAmountMode })}>
              <SelectTrigger id="cr-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fixed">1回あたりの金額（固定）</SelectItem>
                {income && <SelectItem value="hourly">時給 × 予定の時間</SelectItem>}
                <SelectItem value="manual">予定ごとに手で入力</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {form.amountMode === "fixed" && (
            <Field label={income ? "1回あたりの収入" : "1回あたりの支出"} htmlFor="cr-fixed">
              <AmountInput id="cr-fixed" value={form.fixedAmount || null} onChange={(v) => set({ fixedAmount: v ?? 0 })} />
            </Field>
          )}
          {form.amountMode === "hourly" && (
            <div className="grid grid-cols-3 gap-3">
              <Field label="時給" htmlFor="cr-rate" hint={form.incomeSource === "uber_eats" ? "経費を引いた実質の時給" : undefined}>
                <AmountInput id="cr-rate" value={form.hourlyRate || null} onChange={(v) => set({ hourlyRate: v ?? 0 })} />
              </Field>
              <Field label="無給の休憩（分）" htmlFor="cr-break">
                <Input id="cr-break" type="number" min={0} max={600} inputMode="numeric" value={form.unpaidBreakMinutes} onChange={(e) => set({ unpaidBreakMinutes: Number(e.target.value) })} />
              </Field>
              <Field label="終日予定の時間" htmlFor="cr-allday">
                <Input id="cr-allday" type="number" min={0} max={24} step={0.5} inputMode="decimal" value={form.allDayHours} onChange={(e) => set({ allDayHours: Number(e.target.value) })} />
              </Field>
            </div>
          )}
          {form.amountMode === "manual" && <p className="text-muted-foreground text-xs">カレンダー連携の画面で、予定ごとに金額を入れてください。金額を入れるまで予定は作りません。</p>}

          {income && (
            <div className="grid gap-3 rounded-lg border p-3">
              <Field label="給料日" htmlFor="cr-pay">
                <Select
                  value={pd.mode}
                  onValueChange={(v) =>
                    set({
                      payday:
                        v === "monthly"
                          ? { mode: "monthly", closingDay: 0, payDay: 25, monthOffset: 1 }
                          : v === "weekly"
                            ? { mode: "weekly", weekday: 1 }
                            : { mode: "same_day" },
                    })
                  }
                >
                  <SelectTrigger id="cr-pay">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="same_day">勤務した日（日払い・現金）</SelectItem>
                    <SelectItem value="monthly">月ごとの締め日・支払日</SelectItem>
                    <SelectItem value="weekly">毎週決まった曜日</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {pd.mode === "monthly" && (
                <div className="grid grid-cols-3 gap-3">
                  <Field label="締め日" htmlFor="cr-close" hint="0 = 月末">
                    <Input
                      id="cr-close"
                      type="number"
                      min={0}
                      max={31}
                      inputMode="numeric"
                      value={pd.closingDay}
                      onChange={(e) => set({ payday: { ...pd, closingDay: Number(e.target.value) } })}
                    />
                  </Field>
                  <Field label="支払月" htmlFor="cr-offset">
                    <Select value={String(pd.monthOffset)} onValueChange={(v) => set({ payday: { ...pd, monthOffset: Number(v) } })}>
                      <SelectTrigger id="cr-offset">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">当月</SelectItem>
                        <SelectItem value="1">翌月</SelectItem>
                        <SelectItem value="2">翌々月</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="支払日" htmlFor="cr-payday">
                    <Input
                      id="cr-payday"
                      type="number"
                      min={1}
                      max={31}
                      inputMode="numeric"
                      value={pd.payDay}
                      onChange={(e) => set({ payday: { ...pd, payDay: Number(e.target.value) } })}
                    />
                  </Field>
                </div>
              )}
              {pd.mode === "weekly" && (
                <Field label="支払いの曜日" htmlFor="cr-wd" hint="勤務日の後の最初のこの曜日">
                  <Select value={String(pd.weekday)} onValueChange={(v) => set({ payday: { mode: "weekly", weekday: Number(v) } })}>
                    <SelectTrigger id="cr-wd">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS_JA.map((w, i) => (
                        <SelectItem key={w} value={String(i)}>
                          {w}曜日
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <p className="text-muted-foreground text-xs">{paydayText(pd)}。同じ給料日の勤務は1件の予定にまとめます。</p>
            </div>
          )}

          <Field label={income ? "受取口座・受け取り方" : "支払い方法"} htmlFor="cr-acc" hint="選ばなければメインの口座">
            <AccountSelect id="cr-acc" accounts={data.accounts} value={form.accountId ?? ""} onChange={(v) => set({ accountId: v })} />
          </Field>
          <ToggleRow
            label="予定日に自動で確定する"
            hint="金額が決まっているものだけにおすすめ。オフなら「予定と実績の照合」で確認してから確定します。"
            checked={form.autoConfirm}
            onChange={(v) => set({ autoConfirm: v })}
          />
          <ToggleRow label="有効" checked={form.enabled} onChange={(v) => set({ enabled: v })} />
          <Field label="メモ（任意）" htmlFor="cr-memo">
            <Textarea id="cr-memo" rows={2} value={form.memo} onChange={(e) => set({ memo: e.target.value })} maxLength={300} />
          </Field>

          {form.pattern.trim() && (
            <div className="bg-muted/50 rounded-lg p-3 text-xs" aria-live="polite">
              {hits.length === 0 ? (
                <p className="text-muted-foreground">読み込んだ予定のうち、このキーワードに当たる予定はまだありません。</p>
              ) : (
                <>
                  <p className="mb-1 font-medium">当たる予定：{hits.length}件（これから {upcomingHits.length}件）</p>
                  <ul className="space-y-0.5">
                    {sample.map((e) => {
                      const a = eventAmount(e, draft);
                      const work = eventWorkDate(e);
                      const pay = income ? payDateFor(work, form.payday) : work;
                      return (
                        <li key={e.id} className="flex justify-between gap-2">
                          <span className="truncate">
                            {formatDateJa(work)} {e.summary}
                          </span>
                          <span className="num shrink-0">
                            {a.amount === null ? "金額未設定" : yen(a.amount)}
                            {pay !== work && `（${formatDateJa(pay)}に入金）`}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              {overlap.length > 0 && (
                <p className="text-warning mt-2">
                  「{overlap.map((r) => r.name).join("」「")}」にも当たる予定があります。二重に数えないよう、優先順位が上のルールだけを使います。
                </p>
              )}
            </div>
          )}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {rule ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await deleteCalendarRule(rule.id, today);
                toast("ルールを削除しました（未確定の予定も取り消し。確定済みの記録は残ります）");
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

export function paydayText(pd: PaydaySetting): string {
  if (pd.mode === "same_day") return "勤務した日に受け取り";
  if (pd.mode === "weekly") return `勤務日の後の${WEEKDAYS_JA[pd.weekday]}曜日に受け取り`;
  const close = pd.closingDay <= 0 ? "月末" : `${pd.closingDay}日`;
  const when = pd.monthOffset === 0 ? "当月" : pd.monthOffset === 1 ? "翌月" : "翌々月";
  return `${close}締め・${when}${pd.payDay}日払い`;
}
