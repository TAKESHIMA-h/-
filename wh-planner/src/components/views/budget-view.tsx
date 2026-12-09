"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Pencil, Plus, Trash2 } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatTile, Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { MonthPicker } from "@/components/common/month-picker";
import { MeterList } from "@/components/charts/meter-list";
import { TransactionList } from "@/components/views/transaction-list";
import { EXPENSE_CATEGORY_LABELS } from "@/lib/constants";
import { EXPENSE_CATEGORIES, type ExpenseCategory, type FixedCost } from "@/lib/types";
import { addMonths, formatDateJa, monthNumber, yearOf } from "@/lib/calc/dates";
import { isFixedCostActiveIn } from "@/lib/calc/fixedCosts";
import { pct, yen } from "@/lib/format";
import { addFixedCost, deleteFixedCost, updateFixedCost, updateSettings, ValidationError, type FixedCostInput } from "@/lib/db/repo";

export function BudgetView() {
  const ctx = useReadyData();
  const [editFixed, setEditFixed] = React.useState<FixedCost | "new" | null>(null);
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const { settings } = data;
  const b = s.budget;
  const g = s.goal;
  const committed = b.livingSpent + b.unpaidFixed;
  const usedRatio = settings.livingBudget > 0 ? committed / settings.livingBudget : 0;
  const monthsAfter = g.status === "active" ? g.remainingMonthsInclCurrent - 1 : 0;
  const projectedOver = b.projectedLivingSpend !== null ? b.projectedLivingSpend - settings.livingBudget : 0;
  const food = b.categories.find((c) => c.category === "food");
  const social = b.categories.find((c) => c.category === "social");
  const nextMonth = addMonths(s.month, 1);
  const fixedList = data.fixedCosts.filter((f) => f.deletedAt === null).sort((a, b2) => a.dayOfMonth - b2.dayOfMonth);
  const fixedCats = new Set(fixedList.filter((f) => isFixedCostActiveIn(f, s.month)).map((f) => f.category));
  const nextFixed = fixedList.filter((f) => isFixedCostActiveIn(f, nextMonth)).reduce((sum, f) => sum + f.amount, 0);

  return (
    <div>
      <PageHeader title="月間予算" description={`${yearOf(s.month)}年${monthNumber(s.month)}月・月末まで残り${b.daysLeft}日（今日を含む）`} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="今月あと自由に使える" value={yen(b.freeToSpend)} sub="未払い固定費を確保した後" tone={b.freeToSpend < 0 ? "warning" : "default"} testId="budget-free" />
        <StatTile label="1日あたりの使用可能額" value={yen(b.dailyAllowance)} sub={`今日あと ${yen(b.todayRemaining)}`} tone={b.todayRemaining < 0 ? "warning" : "default"} testId="budget-daily" />
        <StatTile label="今月の残り食費" value={food ? yen(food.remaining) : "予算未設定"} sub={food ? `予算 ${yen(food.budget)}` : undefined} tone={food && food.remaining < 0 ? "warning" : "default"} />
        <StatTile label="今月の残り交際費" value={social ? yen(social.remaining) : "予算未設定"} sub={social ? `予算 ${yen(social.budget)}` : undefined} tone={social && social.remaining < 0 ? "warning" : "default"} />
      </div>

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>生活予算の使い方</CardTitle>
          <CardDescription>仕送り（{yen(settings.monthlyAllowance)}）を基本に、生活予算 {yen(settings.livingBudget)} で計算しています。</CardDescription>
        </CardHeader>
        <CardContent>
          <Progress value={usedRatio * 100} tone={usedRatio > 1 ? "destructive" : usedRatio >= 0.9 ? "warning" : "primary"} aria-label="生活予算の使用率" />
          <p className="text-muted-foreground mt-1.5 text-xs">確定済み＋未払い固定費で予算の{pct(usedRatio)}</p>
          <div className="mt-3 divide-y">
            <Row label="生活予算" value={yen(settings.livingBudget)} />
            <Row label="確定済みの生活費" value={b.livingSpent ? `−${yen(b.livingSpent)}` : yen(0)} hint={`固定費 ${yen(b.fixedPaid)}・変動費 ${yen(b.variableSpent)}`} />
            <Row label="今月の残り生活予算" value={yen(b.remainingLiving)} strong />
            <Row label="未払いの固定費（確保）" value={b.unpaidFixed ? `−${yen(b.unpaidFixed)}` : yen(0)} />
            <Row label="自由に使えるお金" value={yen(b.freeToSpend)} strong tone={b.freeToSpend < 0 ? "warning" : "default"} />
            <Row label={`÷ 残り${b.daysLeft}日 = 1日あたり`} value={yen(b.dailyAllowance)} />
            {b.outsideBudgetSpent > 0 && <Row label="生活予算の対象外（必要経費・ワーホリ準備費など）" value={yen(b.outsideBudgetSpent)} />}
          </div>
        </CardContent>
      </Card>

      {(b.overBudget > 0 || projectedOver > 0) && (
        <div className="bg-warning-soft mt-4 flex gap-3 rounded-xl p-4 text-sm" role="status">
          <AlertTriangle className="text-warning mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="space-y-1">
            {b.overBudget > 0 ? (
              <p>
                生活予算を<span className="num font-semibold">{yen(b.overBudget)}</span>超えています（未払いの固定費を含む）。
              </p>
            ) : (
              <p>
                今のペースでは、月末に約<span className="num font-semibold">{yen(projectedOver)}</span>超える見込みです（月末見込み {yen(b.projectedLivingSpend ?? 0)}）。
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              翌月以降への影響：収入で補えない場合、今月の貯金が{yen(Math.max(b.overBudget, projectedOver))}減り、
              {monthsAfter > 0
                ? `来月以降の必要貯金額が月あたり約${yen(Math.ceil(Math.max(b.overBudget, projectedOver) / monthsAfter))}増えます。`
                : "年間目標までの残額がその分増えます。"}
              アルバイト収入で{yen(Math.max(b.overBudget, projectedOver))}多く稼げば、貯金目標への影響はありません。
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <SectionTitle>カテゴリー別</SectionTitle>
          <Card>
            <CardContent>
              <MeterList
                items={[
                  ...b.categories.map((c) => {
                    const isFixed = fixedCats.has(c.category);
                    return {
                      key: c.category,
                      label: EXPENSE_CATEGORY_LABELS[c.category],
                      value: c.spent + c.planned,
                      limit: c.budget,
                      fixed: isFixed,
                      sub: isFixed
                        ? c.planned > 0
                          ? `固定費・未払い ${yen(c.planned)} を確保`
                          : "固定費・支払済み"
                        : `残り ${yen(c.remaining)}`,
                    };
                  }),
                  {
                    key: "unbudgeted",
                    label: "その他（予算を決めていないカテゴリー）",
                    value: b.unbudgeted.spent,
                    limit: b.unbudgeted.allocated,
                    sub: `残り ${yen(b.unbudgeted.remaining)}`,
                  },
                ]}
              />
            </CardContent>
          </Card>
        </div>
        <div>
          <SectionTitle>未払いの固定費</SectionTitle>
          <TransactionList items={b.unpaidFixedItems} compact emptyText="今月の固定費はすべて確定済みです。" />
          <p className="text-muted-foreground mt-2 text-xs">
            来月（{monthNumber(nextMonth)}月）の固定費の予定：<span className="num">{yen(nextFixed)}</span>。月が変わると自動で予定支出に登録されます。
          </p>
        </div>
      </div>

      <SectionTitle
        aside={
          <Button size="sm" variant="outline" onClick={() => setEditFixed("new")}>
            <Plus aria-hidden />
            追加
          </Button>
        }
      >
        固定費（毎月の予定支出）
      </SectionTitle>
      <Card className="py-2">
        <CardContent className="divide-y px-3">
          {fixedList.length === 0 && <p className="text-muted-foreground py-4 text-center text-sm">固定費はありません</p>}
          {fixedList.map((f) => (
            <div key={f.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {f.name}
                  {!f.active && <Badge variant="secondary">停止中</Badge>}
                </div>
                <div className="text-muted-foreground text-xs">
                  {EXPENSE_CATEGORY_LABELS[f.category]}・毎月{f.dayOfMonth}日
                  {f.endMonth ? `・${f.endMonth.replace("-", "年")}月まで` : ""}
                </div>
              </div>
              <span className="num text-sm font-semibold">{yen(f.amount)}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => setEditFixed(f)} aria-label={`${f.name}を編集`}>
                <Pencil aria-hidden />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <BudgetSettings key={settings.updatedAt} />

      <FixedCostDialog
        key={editFixed === null ? "closed" : editFixed === "new" ? "new" : editFixed.id}
        open={editFixed !== null}
        fixed={editFixed === "new" ? null : editFixed}
        today={today}
        onClose={() => setEditFixed(null)}
      />
    </div>
  );
}

function BudgetSettings() {
  const ctx = useReadyData()!;
  const { settings } = ctx.data;
  const [living, setLiving] = React.useState<number | null>(settings.livingBudget);
  const [allowance, setAllowance] = React.useState<number | null>(settings.monthlyAllowance);
  const [budgets, setBudgets] = React.useState<Partial<Record<ExpenseCategory, number | null>>>({ ...settings.categoryBudgets });
  const [excluded, setExcluded] = React.useState<ExpenseCategory[]>(settings.excludedFromLivingBudget);
  const allocated = EXPENSE_CATEGORIES.filter((c) => !excluded.includes(c)).reduce((s, c) => s + (budgets[c] ?? 0), 0);
  const free = (living ?? 0) - allocated;

  const save = async () => {
    if (living === null || allowance === null) return toast.error("生活予算と仕送りを入力してください");
    if (free < 0) return toast.error("カテゴリー予算の合計が生活予算を超えています");
    const cleaned = Object.fromEntries(Object.entries(budgets).filter(([, v]) => v && v > 0)) as Partial<Record<ExpenseCategory, number>>;
    await updateSettings({ livingBudget: living, monthlyAllowance: allowance, categoryBudgets: cleaned, excludedFromLivingBudget: excluded });
    toast.success("予算を保存しました");
  };

  return (
    <>
      <SectionTitle>予算の配分</SectionTitle>
      <Card>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="毎月の仕送り（見込み）" htmlFor="b-allow" hint="未受取の分は「あと稼ぐ額」の計算で見込みます">
              <AmountInput id="b-allow" value={allowance} onChange={setAllowance} />
            </Field>
            <Field label="月の生活予算" htmlFor="b-living">
              <AmountInput id="b-living" value={living} onChange={setLiving} />
            </Field>
          </div>
          <div>
            <div className="text-muted-foreground mb-2 grid grid-cols-[1fr_8rem_4.5rem] gap-2 text-xs">
              <span>カテゴリー</span>
              <span className="text-right">月の予算</span>
              <span className="text-center">予算の対象</span>
            </div>
            <div className="space-y-1.5">
              {EXPENSE_CATEGORIES.map((c) => {
                const isExcluded = excluded.includes(c);
                return (
                  <div key={c} className="grid grid-cols-[1fr_8rem_4.5rem] items-center gap-2">
                    <span className={isExcluded ? "text-muted-foreground text-sm line-through" : "text-sm"}>{EXPENSE_CATEGORY_LABELS[c]}</span>
                    <AmountInput
                      aria-label={`${EXPENSE_CATEGORY_LABELS[c]}の予算`}
                      value={budgets[c] ?? null}
                      onChange={(v) => setBudgets((b) => ({ ...b, [c]: v }))}
                      placeholder="—"
                      disabled={isExcluded}
                    />
                    <div className="flex justify-center">
                      <Switch
                        checked={!isExcluded}
                        onCheckedChange={(on) => setExcluded((ex) => (on ? ex.filter((x) => x !== c) : [...ex, c]))}
                        aria-label={`${EXPENSE_CATEGORY_LABELS[c]}を生活予算の対象にする`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bg-muted/60 rounded-lg p-3 text-sm">
            <Row label="カテゴリーに配分した合計" value={yen(allocated)} />
            <Row label="その他の自由枠（予算未設定のカテゴリー用）" value={yen(free)} tone={free < 0 ? "warning" : "default"} strong />
            <p className="text-muted-foreground mt-1 text-xs">
              「予算の対象」をオフにしたカテゴリー（初期設定ではワーホリ準備費）は、生活予算ではなく貯金から支払う扱いになります。貯金額の集計には含まれます。
            </p>
          </div>
          <div className="flex justify-end">
            <Button onClick={save}>予算を保存</Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function FixedCostDialog({ open, fixed, today, onClose }: { open: boolean; fixed: FixedCost | null; today: string; onClose: () => void }) {
  const ctx = useReadyData()!;
  const accounts = ctx.data.accounts.filter((a) => a.deletedAt === null && !a.archived);
  const empty: FixedCostInput = {
    name: "",
    category: "telecom",
    amount: 0,
    dayOfMonth: 25,
    accountId: accounts.find((a) => a.kind === "bank_main")?.id ?? accounts[0]?.id ?? "",
    startMonth: today.slice(0, 7),
    endMonth: null,
    active: true,
  };
  const [form, setForm] = React.useState<FixedCostInput>(fixed ?? empty);
  const [error, setError] = React.useState<string | null>(null);
  const y = Number(today.slice(0, 4));

  const save = async () => {
    try {
      if (fixed) await updateFixedCost(fixed.id, form, today);
      else await addFixedCost(form, today);
      toast.success(fixed ? "固定費を更新しました（未払いの予定支出にも反映）" : "固定費を追加しました");
      onClose();
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : "保存できませんでした");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{fixed ? "固定費を編集" : "固定費を追加"}</DialogTitle>
          <DialogDescription>毎月、予定支出として自動登録されます。支払ったら実際の金額で確定してください。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="名前" htmlFor="fc-name">
            <Input id="fc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：スマホ代" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="金額（予定）" htmlFor="fc-amount">
              <AmountInput id="fc-amount" value={form.amount || null} onChange={(v) => setForm({ ...form, amount: v ?? 0 })} />
            </Field>
            <Field label="支払日" htmlFor="fc-day">
              <Input id="fc-day" type="number" min={1} max={31} inputMode="numeric" value={form.dayOfMonth} onChange={(e) => setForm({ ...form, dayOfMonth: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="カテゴリー" htmlFor="fc-cat">
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v as ExpenseCategory })}>
                <SelectTrigger id="fc-cat">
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
            <Field label="支払口座" htmlFor="fc-acc">
              <Select value={form.accountId} onValueChange={(v) => setForm({ ...form, accountId: v })}>
                <SelectTrigger id="fc-acc">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="開始月" htmlFor="fc-start">
            <MonthPicker id="fc-start" value={form.startMonth} onChange={(m) => setForm({ ...form, startMonth: m })} fromYear={y - 1} toYear={y + 3} />
          </Field>
          <label className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
            <span>終了月を設定する（例：渡航前に解約）</span>
            <Switch
              checked={form.endMonth !== null}
              onCheckedChange={(on) => setForm({ ...form, endMonth: on ? "2028-03" : null })}
              aria-label="終了月を設定"
            />
          </label>
          {form.endMonth && <MonthPicker value={form.endMonth} onChange={(m) => setForm({ ...form, endMonth: m })} fromYear={y} toYear={y + 3} />}
          <label className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
            <span>有効（オフにすると今月以降の予定支出を作りません）</span>
            <Switch checked={form.active} onCheckedChange={(on) => setForm({ ...form, active: on })} aria-label="有効" />
          </label>
          {fixed && <p className="text-muted-foreground text-xs">変更は今月以降の未払いの予定支出に反映されます。確定済みの支払いは変わりません。作成日：{formatDateJa(fixed.createdAt.slice(0, 10), true)}</p>}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {fixed ? (
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={async () => {
                await deleteFixedCost(fixed.id, today);
                toast("固定費を削除しました（今月以降の未払い分も取り消し）");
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
