"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, Plane, Upload } from "lucide-react";
import { useAppData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { MonthPicker } from "@/components/common/month-picker";
import { Row } from "@/components/common/stat";
import { completeSetup, ValidationError, type SetupInput } from "@/lib/db/repo";
import { parseBackup, restoreBackup } from "@/lib/db/backup";
import { DEFAULT_DAILY_BUDGETS, DEFAULT_FIXED_COSTS, DEFAULT_IDEAL_GOAL, DEFAULT_INCOME_PLAN, DEFAULT_THRESHOLD_AMOUNT, EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS, WORK_SOURCES } from "@/lib/constants";
import { dayOf, diffMonths, formatDateJa, isValidISODate, monthOf, yearOf } from "@/lib/calc/dates";
import { yen } from "@/lib/format";
import { monthlyAllotment } from "@/lib/calc/daily-budget";
import type { ExpenseCategory, IncomeSource } from "@/lib/types";

const STEPS = ["目標", "現在のお金", "毎月のお金", "今月のこれまで", "確認"] as const;

interface FixedRow {
  name: string;
  category: ExpenseCategory;
  amount: number | null;
  dayOfMonth: number;
  paidThisMonth: boolean;
}

export function SetupWizard() {
  const router = useRouter();
  const { loaded, ready, today } = useAppData();
  const [step, setStep] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // 保存が終わったら、読み込み直した設定に反映されてからホームへ移る
  // （すぐに移ると、まだ「初期設定前」と判定されて初期設定画面に戻されることがある）
  const [done, setDone] = React.useState(false);
  React.useEffect(() => {
    if (done && ready) router.replace("/");
  }, [done, ready, router]);

  // 1. 目標
  const [departureDate, setDepartureDate] = React.useState("2028-04-01");
  const [goalAmount, setGoalAmount] = React.useState<number | null>(1000000);
  const [goalStart, setGoalStart] = React.useState("2027-01");
  const [goalEnd, setGoalEnd] = React.useState("2027-12");
  const [postReturnFund, setPostReturnFund] = React.useState<number | null>(1000000);
  const [preDepartureGoal, setPreDepartureGoal] = React.useState<number | null>(null);
  const [idealGoal, setIdealGoal] = React.useState<number | null>(DEFAULT_IDEAL_GOAL);
  // 2. 現在のお金（未確定の情報は本人が入力する。初期値は空）
  const [savings, setSavings] = React.useState<number | null>(null);
  const [cash, setCash] = React.useState<number | null>(null);
  const [mainBank, setMainBank] = React.useState<number | null>(null);
  const [cashless, setCashless] = React.useState<number | null>(null);
  // 3. 毎月のお金
  const [allowance, setAllowance] = React.useState<number | null>(86000);
  const [allowanceDay, setAllowanceDay] = React.useState(1);
  const [plan, setPlan] = React.useState<Record<"lalacoop" | "uber_eats" | "fishing_port", number | null>>({
    lalacoop: DEFAULT_INCOME_PLAN.lalacoop,
    uber_eats: DEFAULT_INCOME_PLAN.uber_eats,
    fishing_port: DEFAULT_INCOME_PLAN.fishing_port,
  });
  const [livingBudget, setLivingBudget] = React.useState<number | null>(86000);
  const [foodDaily, setFoodDaily] = React.useState<number | null>(DEFAULT_DAILY_BUDGETS.food.dailyAmount);
  const [foodMonthly, setFoodMonthly] = React.useState<number | null>(DEFAULT_DAILY_BUDGETS.food.monthlyAmount);
  const [socialMonthly, setSocialMonthly] = React.useState<number | null>(DEFAULT_DAILY_BUDGETS.social.monthlyAmount);
  const [threshold, setThreshold] = React.useState<number | null>(DEFAULT_THRESHOLD_AMOUNT);
  const [fixed, setFixed] = React.useState<FixedRow[]>(
    DEFAULT_FIXED_COSTS.map((f) => ({ ...f, amount: f.amount, dayOfMonth: 25, paidThisMonth: false })),
  );
  // 4. 今月のこれまで
  const [allowanceReceived, setAllowanceReceived] = React.useState<number | null>(null);
  const [workIncome, setWorkIncome] = React.useState<number | null>(null);
  const [workSource, setWorkSource] = React.useState<IncomeSource>("fishing_port");
  const [livingSpent, setLivingSpent] = React.useState<number | null>(null);

  const canBackfill = today ? dayOf(today) > 1 : false;
  const fixedTotal = fixed.reduce((s, f) => s + (f.amount ?? 0), 0);
  const dailyBudgets = {
    food: { ...DEFAULT_DAILY_BUDGETS.food, dailyAmount: foodDaily ?? 0, monthlyAmount: foodMonthly ?? 0 },
    social: { ...DEFAULT_DAILY_BUDGETS.social, monthlyAmount: socialMonthly ?? 0 },
  };
  // 31日ある月を基準にした、食費・交際費の月の予算
  const dailyMonthly = monthlyAllotment(dailyBudgets.food, "2027-01") + monthlyAllotment(dailyBudgets.social, "2027-01");
  const plannedTotal = fixedTotal + dailyMonthly;
  const thisYear = today ? yearOf(today) : 2026;

  if (!loaded || !today || done) return null;
  if (ready) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>初期設定は完了しています</CardTitle>
          <CardDescription>目標や予算は「設定」「貯金目標」画面からいつでも変更できます。</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/">ホームへ</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const validate = (s: number): string | null => {
    if (s === 0) {
      if (!isValidISODate(departureDate)) return "出発予定日を入力してください";
      if (departureDate <= today) return "出発予定日は今日より後の日付にしてください";
      if (!goalAmount || goalAmount <= 0) return "追加貯金の目標額を入力してください";
      if (diffMonths(goalStart, goalEnd) < 0) return "目標期間の終了月は開始月以降にしてください";
      if (postReturnFund === null) return "帰国後の就活資金を入力してください（不要なら0）";
      if (idealGoal && idealGoal < goalAmount) return "理想の目標額は最低目標以上にしてください（不要なら空欄）";
    }
    if (s === 1 && savings === null) return "現在の貯金額を入力してください（0円でも可）";
    if (s === 2) {
      if (allowance === null || livingBudget === null) return "仕送りと生活予算を入力してください";
      if (!Number.isInteger(allowanceDay) || allowanceDay < 1 || allowanceDay > 31) return "仕送りの入金日は1〜31で入力してください";
      if (fixedTotal > livingBudget) return "固定費の合計が生活予算を超えています";
    }
    return null;
  };

  const next = () => {
    const e = validate(step);
    setError(e);
    if (e) return;
    let n = step + 1;
    if (n === 3 && !canBackfill) n = 4;
    setStep(n);
    window.scrollTo({ top: 0 });
  };
  const back = () => {
    setError(null);
    let n = step - 1;
    if (n === 3 && !canBackfill) n = 2;
    setStep(Math.max(0, n));
  };

  const finish = async () => {
    setSaving(true);
    setError(null);
    try {
      const input: SetupInput = {
        today,
        departureDate,
        goalAmount: goalAmount ?? 0,
        goalStartMonth: goalStart,
        goalEndMonth: goalEnd,
        postReturnFund: postReturnFund ?? 0,
        preDepartureTotalGoal: preDepartureGoal && preDepartureGoal > 0 ? preDepartureGoal : null,
        monthlyAllowance: allowance ?? 0,
        allowanceDay,
        incomePlan: { lalacoop: plan.lalacoop ?? 0, uber_eats: plan.uber_eats ?? 0, fishing_port: plan.fishing_port ?? 0 },
        idealGoalAmount: idealGoal && idealGoal > 0 ? idealGoal : null,
        livingBudget: livingBudget ?? 0,
        categoryBudgets: Object.fromEntries(fixed.filter((f) => (f.amount ?? 0) > 0).map((f) => [f.category, f.amount ?? 0])),
        dailyBudgets,
        incomeThreshold: threshold ?? DEFAULT_THRESHOLD_AMOUNT,
        accounts: [
          { name: "貯金用口座", kind: "bank_savings", balance: savings ?? 0, isSavings: true },
          { name: "メイン銀行口座", kind: "bank_main", balance: mainBank ?? 0, isSavings: false },
          { name: "現金", kind: "cash", balance: cash ?? 0, isSavings: false },
          { name: "キャッシュレス決済", kind: "cashless", balance: cashless ?? 0, isSavings: false },
        ],
        fixedCosts: fixed.map((f) => ({ ...f, amount: f.amount ?? 0, paidThisMonth: canBackfill && f.paidThisMonth })),
        thisMonth: {
          allowanceReceived: allowanceReceived ?? 0,
          workIncome: workIncome ?? 0,
          workSource,
          livingSpent: livingSpent ?? 0,
        },
      };
      await completeSetup(input);
      toast.success("初期設定が完了しました");
      setDone(true);
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : "保存に失敗しました。もう一度お試しください");
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  const onRestore = async (file: File) => {
    try {
      const parsed = parseBackup(await file.text());
      await restoreBackup(parsed);
      toast.success("バックアップから復元しました");
      setDone(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "復元に失敗しました");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <span className="bg-primary text-primary-foreground flex size-10 items-center justify-center rounded-xl">
          <Plane className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-xl font-bold">はじめに設定しましょう</h1>
          <p className="text-muted-foreground text-sm">目標から逆算して、毎月のお金と働き方を管理します。</p>
        </div>
      </div>

      <div>
        <div className="text-muted-foreground mb-2 flex justify-between text-xs">
          <span>
            ステップ {step + 1} / {STEPS.length}：{STEPS[step]}
          </span>
        </div>
        <Progress value={((step + 1) / STEPS.length) * 100} />
      </div>

      {step === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>目標</CardTitle>
            <CardDescription>あとから「貯金目標」画面で自由に変更できます。</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field label="ワーホリ出発予定日" htmlFor="dep">
              <Input id="dep" type="date" value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="追加貯金の目標額（最低）" htmlFor="goal" hint="100万円を12か月で貯める場合、月平均は約83,333円です。">
                <AmountInput id="goal" value={goalAmount} onChange={setGoalAmount} />
              </Field>
              <Field label="理想の目標額（任意）" htmlFor="goal-ideal" hint="見込みと比べて表示します">
                <AmountInput id="goal-ideal" value={idealGoal} onChange={setIdealGoal} placeholder="未設定" />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="目標期間（開始）" htmlFor="gs">
                <MonthPicker id="gs" value={goalStart} onChange={setGoalStart} fromYear={thisYear} toYear={thisYear + 2} />
              </Field>
              <Field label="目標期間（終了）" htmlFor="ge">
                <MonthPicker id="ge" value={goalEnd} onChange={setGoalEnd} fromYear={thisYear} toYear={thisYear + 2} />
              </Field>
            </div>
            <Field label="帰国後の就活資金" htmlFor="post" hint="帰国時点で残しておきたい金額です。シミュレーションで確保できるか確認できます。">
              <AmountInput id="post" value={postReturnFund} onChange={setPostReturnFund} />
            </Field>
            <Field label="渡航前の総貯金目標（任意）" htmlFor="pre" hint="出発時点で持っていたい総額。未定なら空欄のままで大丈夫です。">
              <AmountInput id="pre" value={preDepartureGoal} onChange={setPreDepartureGoal} placeholder="未設定" />
            </Field>
            <div className="bg-muted/60 rounded-lg p-3 text-sm">
              <p className="font-medium">以前のデータがある場合</p>
              <p className="text-muted-foreground mt-1 text-xs">バックアップ（JSON）から復元すると、この設定は不要です。</p>
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm text-primary hover:underline">
                <Upload className="size-4" aria-hidden />
                バックアップから復元
                <input
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => e.target.files?.[0] && onRestore(e.target.files[0])}
                />
              </label>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>現在のお金</CardTitle>
            <CardDescription>
              今日（{formatDateJa(today, true)}）時点の残高を入力してください。今日以降の収入・支出がここから反映されます。
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field label="現在の貯金額" htmlFor="sv" hint="「貯金用口座」として登録します。0円でも構いません。">
              <AmountInput id="sv" value={savings} onChange={setSavings} placeholder="0" autoFocus />
            </Field>
            <p className="text-muted-foreground text-xs">生活用のお金（任意・わからなければ空欄で0円）</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="現金" htmlFor="cs">
                <AmountInput id="cs" value={cash} onChange={setCash} placeholder="0" />
              </Field>
              <Field label="メイン銀行口座" htmlFor="mb">
                <AmountInput id="mb" value={mainBank} onChange={setMainBank} placeholder="0" />
              </Field>
              <Field label="キャッシュレス残高" htmlFor="cl">
                <AmountInput id="cl" value={cashless} onChange={setCashless} placeholder="0" />
              </Field>
            </div>
            <p className="text-muted-foreground text-xs">口座の追加・名前の変更・残高の調整は「資産・口座」画面でできます。</p>
          </CardContent>
        </Card>
      )}

      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>毎月のお金</CardTitle>
            <CardDescription>仕送りで生活費を賄い、アルバイト収入を貯金に回す前提で予算を作ります。</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="毎月の仕送り" htmlFor="al">
                <AmountInput id="al" value={allowance} onChange={setAllowance} />
              </Field>
              <Field label="仕送りの入金日" htmlFor="al-day" hint="毎月この日に予定の収入として登録します">
                <Input id="al-day" type="number" min={1} max={31} inputMode="numeric" value={allowanceDay} onChange={(e) => setAllowanceDay(Number(e.target.value))} />
              </Field>
              <Field label="月の生活予算" htmlFor="lb" hint="初期値は仕送りと同じ額です">
                <AmountInput id="lb" value={livingBudget} onChange={setLivingBudget} />
              </Field>
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">アルバイトの収入目標（月）</p>
              <p className="text-muted-foreground mb-2 text-xs">実際の収入ではなく目標です。勤務の予定や実績が入るまで、貯金の見込みに使います。</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {(["lalacoop", "uber_eats", "fishing_port"] as const).map((k) => (
                  <Field key={k} label={INCOME_SOURCE_LABELS[k]} htmlFor={`plan-${k}`} hint={k === "uber_eats" ? "経費を引いた額" : undefined}>
                    <AmountInput id={`plan-${k}`} value={plan[k]} onChange={(v) => setPlan({ ...plan, [k]: v })} placeholder="0" />
                  </Field>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-2 text-sm font-medium">固定費（毎月、予定支出として自動登録）</p>
              <div className="space-y-2">
                {fixed.map((f, i) => (
                  <div key={f.category} className="grid grid-cols-[1fr_7.5rem_5rem] items-center gap-2">
                    <span className="text-sm">{f.name}</span>
                    <AmountInput
                      aria-label={`${f.name}の金額`}
                      value={f.amount}
                      onChange={(v) => setFixed((rows) => rows.map((r, j) => (j === i ? { ...r, amount: v } : r)))}
                    />
                    <div className="relative">
                      <Input
                        aria-label={`${f.name}の支払日`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={31}
                        value={f.dayOfMonth}
                        className="pr-6 text-right"
                        onChange={(e) =>
                          setFixed((rows) => rows.map((r, j) => (j === i ? { ...r, dayOfMonth: Math.min(31, Math.max(1, Number(e.target.value) || 1)) } : r)))
                        }
                      />
                      <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs">日</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                合計 {yen(fixedTotal)}。電気・ガスなど金額が変わるものは、支払ったときに実際の額で確定できます（二重には計上されません）。
              </p>
            </div>
            <div className="space-y-3 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">食費・交際費の日次予算</p>
                <p className="text-muted-foreground text-xs">
                  毎日予算が付与され、使わなかった分は翌日に繰り越されます（使いすぎた分は翌日から差し引き）。毎月1日にリセットされます。
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="食費：1日あたり" htmlFor="fd">
                  <AmountInput id="fd" value={foodDaily} onChange={setFoodDaily} />
                </Field>
                <Field label="食費：月の上限" htmlFor="fm" hint="31日の月も上限まで">
                  <AmountInput id="fm" value={foodMonthly} onChange={setFoodMonthly} />
                </Field>
                <Field label="交際費・その他：月間予算" htmlFor="sm" hint="月の日数で割って毎日付与">
                  <AmountInput id="sm" value={socialMonthly} onChange={setSocialMonthly} />
                </Field>
              </div>
              <p className="text-muted-foreground text-xs">
                食費には外食、交際費・その他には交通費・ガソリン代・日用品・趣味・その他も含めます。振り分けは「月間予算」画面で変更できます。
              </p>
            </div>
            {livingBudget !== null && (
              <div className="bg-muted/60 rounded-lg p-3 text-xs">
                <p className="text-muted-foreground">
                  固定費 {yen(fixedTotal)} ＋ 食費・交際費 最大{yen(dailyMonthly)} ＝ <span className="num font-medium text-foreground">{yen(plannedTotal)}</span>
                </p>
                {plannedTotal > livingBudget ? (
                  <div className="mt-1.5 space-y-2">
                    <p className="text-warning">
                      生活予算（{yen(livingBudget)}）を{yen(plannedTotal - livingBudget)}上回っています。超えた分はアルバイト収入でまかなう想定になります。
                    </p>
                    <Button size="sm" variant="outline" type="button" onClick={() => setLivingBudget(plannedTotal)}>
                      生活予算を{yen(plannedTotal)}にする
                    </Button>
                  </div>
                ) : (
                  <p className="text-muted-foreground mt-1">
                    残り <span className="num font-medium text-foreground">{yen(livingBudget - plannedTotal)}</span> は、予算を決めていないカテゴリー（通信費など）に使える枠です。
                  </p>
                )}
              </div>
            )}
            <Field label="意識している年間収入の基準" htmlFor="th" hint="税金や扶養の条件で基準は変わります。年間収入・扶養の画面で計算方法も含めて変更できます。">
              <AmountInput id="th" value={threshold} onChange={setThreshold} />
            </Field>
          </CardContent>
        </Card>
      )}

      {step === 3 && (
        <Card>
          <CardHeader>
            <CardTitle>今月のこれまで（任意）</CardTitle>
            <CardDescription>
              {monthOf(today).slice(5).replace(/^0/, "")}月1日〜昨日の分を入れると、今月の予算と貯金額が正確になります。残高には影響しません。わからなければ空欄で進めてください。
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field label="今月すでに受け取った仕送り" htmlFor="ar">
              <AmountInput id="ar" value={allowanceReceived} onChange={setAllowanceReceived} placeholder="0" />
            </Field>
            <div className="grid gap-2">
              <p className="text-sm font-medium">今月すでに支払った固定費</p>
              {fixed.filter((f) => (f.amount ?? 0) > 0).map((f) => (
                <label key={f.category} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <span>
                    {f.name} <span className="text-muted-foreground num">{yen(f.amount ?? 0)}</span>
                  </span>
                  <Switch
                    checked={f.paidThisMonth}
                    onCheckedChange={(c) => setFixed((rows) => rows.map((r) => (r.category === f.category ? { ...r, paidThisMonth: c } : r)))}
                    aria-label={`${f.name}を支払済みにする`}
                  />
                </label>
              ))}
            </div>
            <Field label="今月これまでの生活費（固定費以外・概算）" htmlFor="ls">
              <AmountInput id="ls" value={livingSpent} onChange={setLivingSpent} placeholder="0" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
              <Field label="今月これまでのアルバイト収入（概算）" htmlFor="wi">
                <AmountInput id="wi" value={workIncome} onChange={setWorkIncome} placeholder="0" />
              </Field>
              <Field label="収入源" htmlFor="ws">
                <Select value={workSource} onValueChange={(v) => setWorkSource(v as IncomeSource)}>
                  <SelectTrigger id="ws">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WORK_SOURCES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {INCOME_SOURCE_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 4 && (
        <Card>
          <CardHeader>
            <CardTitle>確認</CardTitle>
            <CardDescription>この内容で記録を始めます。すべてあとから変更できます。</CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            <Row label="出発予定日" value={formatDateJa(departureDate, true)} />
            <Row label="追加貯金の目標" value={`${yen(goalAmount ?? 0)}（${goalStart.replace("-", "年")}月〜${goalEnd.replace("-", "年")}月）`} />
            <Row label="理想の目標" value={idealGoal ? yen(idealGoal) : "未設定"} />
            <Row label="帰国後の就活資金" value={yen(postReturnFund ?? 0)} />
            <Row label="渡航前の総貯金目標" value={preDepartureGoal ? yen(preDepartureGoal) : "未設定"} />
            <Row label="現在の貯金額" value={yen(savings ?? 0)} />
            <Row label="生活用のお金" value={yen((cash ?? 0) + (mainBank ?? 0) + (cashless ?? 0))} />
            <Row label="仕送り / 生活予算" value={`${yen(allowance ?? 0)}（毎月${allowanceDay}日） / ${yen(livingBudget ?? 0)}`} />
            <Row
              label="アルバイトの収入目標（月）"
              value={yen((plan.lalacoop ?? 0) + (plan.uber_eats ?? 0) + (plan.fishing_port ?? 0))}
              hint={`ララコープ ${yen(plan.lalacoop ?? 0)}・Uber Eats ${yen(plan.uber_eats ?? 0)}・漁港 ${yen(plan.fishing_port ?? 0)}`}
            />
            <Row label="固定費" value={fixed.filter((f) => (f.amount ?? 0) > 0).map((f) => EXPENSE_CATEGORY_LABELS[f.category]).join("・") + `（${yen(fixedTotal)}）`} />
            <Row label="食費の日次予算" value={`1日${yen(foodDaily ?? 0)}・月${yen(foodMonthly ?? 0)}まで`} />
            <Row label="交際費・その他の予算" value={`月${yen(socialMonthly ?? 0)}（日割り）`} />
            <Row label="年間収入の基準" value={yen(threshold ?? 0)} />
          </CardContent>
        </Card>
      )}

      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}

      <div className="flex justify-between gap-3">
        <Button variant="outline" onClick={back} disabled={step === 0 || saving}>
          <ArrowLeft aria-hidden />
          戻る
        </Button>
        {step < STEPS.length - 1 ? (
          <Button onClick={next}>
            次へ
            <ArrowRight aria-hidden />
          </Button>
        ) : (
          <Button onClick={finish} disabled={saving}>
            <Check aria-hidden />
            記録を始める
          </Button>
        )}
      </div>
    </div>
  );
}
