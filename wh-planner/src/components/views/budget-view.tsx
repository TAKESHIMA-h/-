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
import { DailyBudgetCards } from "@/components/common/daily-budget-cards";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TransactionList } from "@/components/views/transaction-list";
import { DAILY_BUDGET_LABELS, DAILY_BUDGET_SHORT_LABELS, EXPENSE_CATEGORY_LABELS } from "@/lib/constants";
import { DAILY_BUDGET_KEYS, EXPENSE_CATEGORIES, type DailyBudgetConfig, type DailyBudgetKey, type ExpenseCategory, type FixedCost } from "@/lib/types";
import { addMonths, daysInMonth, formatDateJa, monthNumber, todayISO, weekdayJa, yearOf } from "@/lib/calc/dates";
import { dailyBudgetsOf, monthlyAllotment, type DailyBudgetStatus } from "@/lib/calc/daily-budget";
import { isFixedCostActiveIn } from "@/lib/calc/fixedCosts";
import { pct, signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addFixedCost, deleteFixedCost, saveBudgetSettings, updateFixedCost, ValidationError, type FixedCostInput } from "@/lib/db/repo";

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
  const nextMonth = addMonths(s.month, 1);
  const fixedList = data.fixedCosts.filter((f) => f.deletedAt === null).sort((a, b2) => a.dayOfMonth - b2.dayOfMonth);
  const fixedCats = new Set(fixedList.filter((f) => isFixedCostActiveIn(f, s.month)).map((f) => f.category));
  const nextFixed = fixedList.filter((f) => isFixedCostActiveIn(f, nextMonth)).reduce((sum, f) => sum + f.amount, 0);

  return (
    <div>
      <PageHeader title="月間予算" description={`${yearOf(s.month)}年${monthNumber(s.month)}月・月末まで残り${b.daysLeft}日（今日を含む）`} />

      <DailyBudgetCards daily={s.daily} />

      <div className="mt-3 grid grid-cols-2 gap-3">
        <StatTile label="今月あと自由に使える" value={yen(b.freeToSpend)} sub="未払い固定費を確保した後" tone={b.freeToSpend < 0 ? "warning" : "default"} testId="budget-free" />
        <StatTile label="今月の残り生活予算" value={yen(b.remainingLiving)} sub={`生活予算 ${yen(settings.livingBudget)}`} tone={b.remainingLiving < 0 ? "warning" : "default"} />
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
                  ...DAILY_BUDGET_KEYS.map((k) => ({
                    key: `daily-${k}`,
                    label: `${DAILY_BUDGET_LABELS[k]}（日次予算）`,
                    value: s.daily[k].monthSpent,
                    limit: s.daily[k].monthBudget,
                    sub: `残り ${yen(s.daily[k].monthRemaining)}・今日あと ${yen(s.daily[k].todayRemaining)}`,
                  })),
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

      <SectionTitle>日ごとの繰り越し（{monthNumber(s.month)}月）</SectionTitle>
      <DailyLedger daily={s.daily} />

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

/** 日次予算の毎日の内訳（新しい日が上） */
function DailyLedger({ daily }: { daily: Record<DailyBudgetKey, DailyBudgetStatus> }) {
  return (
    <Card>
      <CardContent>
        <Tabs defaultValue="food">
          <TabsList>
            {DAILY_BUDGET_KEYS.map((k) => (
              <TabsTrigger key={k} value={k}>
                {DAILY_BUDGET_LABELS[k]}
              </TabsTrigger>
            ))}
          </TabsList>
          {DAILY_BUDGET_KEYS.map((k) => {
            const d = daily[k];
            const rows = [...d.days].reverse();
            return (
              <TabsContent key={k} value={k} className="mt-3">
                <p className="text-muted-foreground mb-2 text-xs">
                  使用可能額 ＝ 前日までの繰越 ＋ 基本予算、翌日への繰越 ＝ 使用可能額 − 支出。過去の支出を直すと自動で計算し直します。毎月1日に繰越は0円に戻ります。
                </p>
                {rows.length === 0 ? (
                  <p className="text-muted-foreground text-sm">まだ記録がありません</p>
                ) : (
                  <div className="max-h-96 overflow-auto">
                    <Table data-testid={`daily-ledger-${k}`} className="text-xs sm:text-sm [&_td]:px-1.5 [&_th]:px-1.5 sm:[&_td]:px-2 sm:[&_th]:px-2">
                      <TableHeader>
                        <TableRow>
                          <TableHead>日付</TableHead>
                          <TableHead className="text-right">繰越</TableHead>
                          <TableHead className="hidden text-right sm:table-cell">基本</TableHead>
                          <TableHead className="text-right">使える</TableHead>
                          <TableHead className="text-right">支出</TableHead>
                          <TableHead className="text-right">翌日へ</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((r) => (
                          <TableRow key={r.date}>
                            <TableCell>{`${monthNumber(r.date.slice(0, 7))}/${Number(r.date.slice(8))}（${weekdayJa(r.date)}）`}</TableCell>
                            <TableCell className={cn("num text-right", r.carryIn < 0 && "text-warning")}>{signedYen(r.carryIn)}</TableCell>
                            <TableCell className="num hidden text-right sm:table-cell">{yen(r.base)}</TableCell>
                            <TableCell className="num text-right">{yen(r.available)}</TableCell>
                            <TableCell className="num text-right">{yen(r.spent)}</TableCell>
                            <TableCell className={cn("num text-right font-medium", r.carryOut < 0 ? "text-warning" : "text-positive")}>{signedYen(r.carryOut)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </TabsContent>
            );
          })}
        </Tabs>
      </CardContent>
    </Card>
  );
}

function BudgetSettings() {
  const ctx = useReadyData()!;
  const { settings } = ctx.data;
  const month = ctx.snapshot.month;
  const initialDaily = dailyBudgetsOf(settings);
  const [living, setLiving] = React.useState<number | null>(settings.livingBudget);
  const [allowance, setAllowance] = React.useState<number | null>(settings.monthlyAllowance);
  const [budgets, setBudgets] = React.useState<Partial<Record<ExpenseCategory, number | null>>>({ ...settings.categoryBudgets });
  const [excluded, setExcluded] = React.useState<ExpenseCategory[]>(settings.excludedFromLivingBudget);
  const [foodDaily, setFoodDaily] = React.useState<number | null>(initialDaily.food.dailyAmount || null);
  const [foodMonthly, setFoodMonthly] = React.useState<number | null>(initialDaily.food.monthlyAmount || null);
  const [socialMonthly, setSocialMonthly] = React.useState<number | null>(initialDaily.social.monthlyAmount || null);
  const [assign, setAssign] = React.useState<Partial<Record<ExpenseCategory, DailyBudgetKey>>>(() =>
    Object.fromEntries(DAILY_BUDGET_KEYS.flatMap((k) => initialDaily[k].categories.map((c) => [c, k]))),
  );

  const daily: Record<DailyBudgetKey, DailyBudgetConfig> = {
    food: { dailyAmount: foodDaily ?? 0, monthlyAmount: foodMonthly ?? 0, categories: EXPENSE_CATEGORIES.filter((c) => assign[c] === "food") },
    social: {
      dailyAmount: initialDaily.social.dailyAmount,
      monthlyAmount: socialMonthly ?? 0,
      categories: EXPENSE_CATEGORIES.filter((c) => assign[c] === "social"),
    },
  };
  const dailyTotal = DAILY_BUDGET_KEYS.reduce((s, k) => s + monthlyAllotment(daily[k], month), 0);
  const allocated = EXPENSE_CATEGORIES.filter((c) => !excluded.includes(c) && !assign[c]).reduce((s, c) => s + (budgets[c] ?? 0), 0);
  const planned = allocated + dailyTotal;
  const free = (living ?? 0) - planned;
  const dim = daysInMonth(month);

  const toggleAssign = (c: ExpenseCategory, k: DailyBudgetKey) =>
    setAssign((a) => {
      const next = { ...a };
      if (next[c] === k) delete next[c];
      else next[c] = k;
      return next;
    });

  const save = async () => {
    if (living === null || allowance === null) return toast.error("生活予算と仕送りを入力してください");
    const cleaned = Object.fromEntries(
      Object.entries(budgets).filter(([c, v]) => v && v > 0 && !assign[c as ExpenseCategory]),
    ) as Partial<Record<ExpenseCategory, number>>;
    try {
      await saveBudgetSettings({ livingBudget: living, monthlyAllowance: allowance, categoryBudgets: cleaned, excludedFromLivingBudget: excluded, dailyBudgets: daily });
      toast.success("予算を保存しました（繰越額は記録から計算し直されます）");
    } catch (e) {
      toast.error(e instanceof ValidationError ? e.message : "保存できませんでした");
    }
  };

  return (
    <>
      <SectionTitle>予算の配分</SectionTitle>
      <Card>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="毎月の仕送り（見込み）" htmlFor="b-allow" hint="未受取の分は「あと稼ぐ額」の計算で見込みます">
              <AmountInput id="b-allow" value={allowance} onChange={setAllowance} />
            </Field>
            <Field label="月の生活予算" htmlFor="b-living">
              <AmountInput id="b-living" value={living} onChange={setLiving} />
            </Field>
          </div>

          <div className="space-y-3 rounded-lg border p-3">
            <div>
              <p className="text-sm font-semibold">食費・交際費の日次予算</p>
              <p className="text-muted-foreground text-xs">
                毎日予算が付与され、使わなかった分は翌日に繰り越されます（使いすぎた分は翌日から差し引き）。毎月1日にリセットされます。
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="食費：1日あたり" htmlFor="b-food-daily">
                <AmountInput id="b-food-daily" value={foodDaily} onChange={setFoodDaily} />
              </Field>
              <Field label="食費：月の上限" htmlFor="b-food-monthly" hint="この額を超えて日次予算を付与しません">
                <AmountInput id="b-food-monthly" value={foodMonthly} onChange={setFoodMonthly} placeholder="上限なし" />
              </Field>
              <Field
                label="交際費・その他：月間予算"
                htmlFor="b-social-monthly"
                hint={`今月は1日あたり約${yen(Math.floor((socialMonthly ?? 0) / dim))}（${dim}日で割る）`}
              >
                <AmountInput id="b-social-monthly" value={socialMonthly} onChange={setSocialMonthly} />
              </Field>
            </div>
            {DAILY_BUDGET_KEYS.map((k) => (
              <div key={k}>
                <p className="mb-1.5 text-xs font-medium">{DAILY_BUDGET_LABELS[k]}に含めるカテゴリー</p>
                <div className="flex flex-wrap gap-1.5">
                  {EXPENSE_CATEGORIES.filter((c) => assign[c] === k || (!assign[c] && !excluded.includes(c) && !FIXED_LIKE.has(c))).map((c) => {
                    const on = assign[c] === k;
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleAssign(c, k)}
                        className={
                          on
                            ? "bg-primary text-primary-foreground rounded-full px-3 py-1 text-xs"
                            : "text-muted-foreground hover:bg-muted rounded-full border px-3 py-1 text-xs"
                        }
                      >
                        {EXPENSE_CATEGORY_LABELS[c]}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <p className="text-muted-foreground text-xs">1つのカテゴリーは食費か交際費のどちらか一方にだけ入れられます。</p>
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
                const managed = assign[c];
                return (
                  <div key={c} className="grid grid-cols-[1fr_8rem_4.5rem] items-center gap-2">
                    <span className={isExcluded ? "text-muted-foreground text-sm line-through" : "text-sm"}>{EXPENSE_CATEGORY_LABELS[c]}</span>
                    {managed ? (
                      <span className="text-muted-foreground text-right text-xs">{DAILY_BUDGET_SHORT_LABELS[managed]}の日次予算</span>
                    ) : (
                      <AmountInput
                        aria-label={`${EXPENSE_CATEGORY_LABELS[c]}の予算`}
                        value={budgets[c] ?? null}
                        onChange={(v) => setBudgets((b) => ({ ...b, [c]: v }))}
                        placeholder="—"
                        disabled={isExcluded}
                      />
                    )}
                    <div className="flex justify-center">
                      <Switch
                        checked={!isExcluded}
                        onCheckedChange={(on) => {
                          setExcluded((ex) => (on ? ex.filter((x) => x !== c) : [...ex, c]));
                          if (!on)
                            setAssign((a) => {
                              const next = { ...a };
                              delete next[c];
                              return next;
                            });
                        }}
                        aria-label={`${EXPENSE_CATEGORY_LABELS[c]}を生活予算の対象にする`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bg-muted/60 rounded-lg p-3 text-sm">
            <Row label="カテゴリーの予算の合計" value={yen(allocated)} />
            <Row label={`食費・交際費の日次予算（${monthNumber(month)}月の分）`} value={yen(dailyTotal)} />
            <Row label="予算の合計" value={yen(planned)} strong />
            <Row
              label={free < 0 ? "生活予算を超えている額" : "その他の自由枠（予算未設定のカテゴリー用）"}
              value={yen(Math.abs(free))}
              tone={free < 0 ? "warning" : "default"}
              strong
            />
            {free < 0 && living !== null && (
              <div className="mt-2 space-y-2">
                <p className="text-warning text-xs">
                  予算の合計が生活予算（{yen(living)}）を{yen(-free)}上回っています。このまま保存すると、超えた分はアルバイト収入でまかなう想定になります。
                </p>
                <Button size="sm" variant="outline" onClick={() => setLiving(planned)}>
                  生活予算を合計（{yen(planned)}）に合わせる
                </Button>
              </div>
            )}
            <p className="text-muted-foreground mt-2 text-xs">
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

/** 固定費として管理するのが普通のカテゴリー（日次予算の候補には出さない） */
const FIXED_LIKE = new Set<ExpenseCategory>(["rent", "electricity", "water", "gas", "telecom"]);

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
          {fixed && <p className="text-muted-foreground text-xs">変更は今月以降の未払いの予定支出に反映されます。確定済みの支払いは変わりません。作成日：{formatDateJa(todayISO(new Date(fixed.createdAt)), true)}</p>}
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
