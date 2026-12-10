"use client";

import * as React from "react";
import { toast } from "sonner";
import { ArrowRight, ArrowRightLeft, Check, ChevronDown, Link2, Minus, Plus } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AmountInput } from "@/components/common/amount-input";
import { cn } from "@/lib/utils";
import { yen, signedYen } from "@/lib/format";
import {
  DEFAULT_KIND_BY_SOURCE,
  EXPENSE_CATEGORY_LABELS,
  INCOME_KIND_LABELS,
  INCOME_SOURCE_LABELS,
  ACCOUNT_KIND_LABELS,
  DAILY_BUDGET_SHORT_LABELS,
} from "@/lib/constants";
import { CATEGORY_ICONS, QUICK_CATEGORY_ORDER, SOURCE_ICONS } from "@/lib/icons";
import { DAILY_BUDGET_KEYS, INCOME_KINDS, INCOME_SOURCES, type ExpenseCategory, type IncomeKind, type IncomeSource, type Transaction, type TransactionType } from "@/lib/types";
import { addTransaction, confirmPlanned, updateTransaction, ValidationError, type TransactionInput } from "@/lib/db/repo";
import { findAutoConfirmedMatch, findPlannedMatch } from "@/lib/calc/match";
import { computeSnapshot, goalPeriodLabel, type Snapshot } from "@/lib/calc/snapshot";
import { formatDateJa, isValidISODate, monthNumber, monthOf } from "@/lib/calc/dates";
import { summarizeMonth } from "@/lib/calc/ledger";
import { makeTransaction } from "@/lib/defaults";

type FormType = Exclude<TransactionType, "adjustment">;

const FIXED_CATS: ExpenseCategory[] = ["rent", "electricity", "water", "gas"];

export interface ImpactRow {
  label: string;
  before: number;
  after: number;
  /** 増えると良い指標か */
  higherIsBetter: boolean;
}

export function TransactionForm({
  initial,
  defaultType = "expense",
  defaultCategory = null,
  onSaved,
  autoFocusAmount = false,
}: {
  initial?: Transaction;
  defaultType?: FormType;
  /** 新規登録で最初に選んでおくカテゴリー（ホームの「＋記録」から） */
  defaultCategory?: ExpenseCategory | null;
  onSaved?: (result: { tx: Transaction | null; impact: ImpactRow[] }) => void;
  autoFocusAmount?: boolean;
}) {
  const ctx = useReadyData();
  const editing = !!initial;
  const [type, setType] = React.useState<FormType>((initial?.type as FormType) ?? defaultType);
  const [amount, setAmount] = React.useState<number | null>(initial?.amount ?? null);
  const [date, setDate] = React.useState<string>(initial?.date ?? ctx?.today ?? "");
  const [category, setCategory] = React.useState<ExpenseCategory | null>(initial?.category ?? defaultCategory);
  const [source, setSource] = React.useState<IncomeSource | null>(initial?.incomeSource ?? null);
  const [kind, setKind] = React.useState<IncomeKind | null>(initial?.incomeKind ?? null);
  // 口座は選ばれていなければ種類ごとの既定の口座を使う（下で導出）
  const [accountChoice, setAccountId] = React.useState<string>(initial?.accountId ?? "");
  const [toAccountChoice, setToAccountId] = React.useState<string>(initial?.toAccountId ?? "");
  const [hours, setHours] = React.useState<string>(initial?.hours != null ? String(initial.hours) : "");
  const [withheld, setWithheld] = React.useState<number | null>(initial?.withheld ?? null);
  const [business, setBusiness] = React.useState<boolean>(!!initial?.businessSource);
  const [memo, setMemo] = React.useState<string>(initial?.memo ?? "");
  const [linkPlanned, setLinkPlanned] = React.useState(true);
  const [showDetail, setShowDetail] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const amountRef = React.useRef<HTMLInputElement>(null);

  const accounts = React.useMemo(
    () => (ctx?.data.accounts ?? []).filter((a) => a.deletedAt === null && !a.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [ctx?.data.accounts],
  );
  const settings = ctx?.data.settings;

  // 既定の口座
  // 編集中の取引の口座は、非表示にした口座でもそのまま使う
  const exists = (id: string | null | undefined): id is string =>
    !!id && (accounts.some((a) => a.id === id) || id === initial?.accountId || id === initial?.toAccountId);
  const mainBank = accounts.find((a) => a.kind === "bank_main")?.id ?? accounts[0]?.id ?? "";
  const defaultAccountId = !settings
    ? ""
    : type === "expense"
      ? exists(settings.defaultExpenseAccountId)
        ? settings.defaultExpenseAccountId
        : (accounts[0]?.id ?? "")
      : type === "income"
        ? source && exists(settings.defaultIncomeAccount[source])
          ? settings.defaultIncomeAccount[source]!
          : mainBank
        : mainBank;
  const accountId = exists(accountChoice) ? accountChoice : defaultAccountId;
  const toAccountId = exists(toAccountChoice)
    ? toAccountChoice
    : type === "transfer"
      ? (accounts.find((a) => a.isSavings && a.id !== accountId)?.id ?? "")
      : "";

  const chooseSource = (s: IncomeSource) => {
    setSource(s);
    setKind(DEFAULT_KIND_BY_SOURCE[s]);
    const acc = settings?.defaultIncomeAccount[s];
    if (acc && accounts.some((a) => a.id === acc)) setAccountId(acc);
  };

  // 同じものの予定（固定収支・サブスク・カレンダー）があれば、その実績として記録する（新規入力時のみ）
  const matched = React.useMemo(() => {
    if (editing || !ctx || !isValidISODate(date)) return null;
    if (type === "expense" && category) return findPlannedMatch(ctx.data.transactions, { type, category, date, amount });
    if (type === "income" && source) return findPlannedMatch(ctx.data.transactions, { type, incomeSource: source, date, amount });
    return null;
  }, [editing, type, ctx, category, source, date, amount]);
  // 予定日に自動で確定済みの同じ収入・支出（もう一度入力すると二重計上になる）
  const autoDone = React.useMemo(() => {
    if (editing || matched || !ctx || !isValidISODate(date)) return null;
    if (type === "expense" && category) return findAutoConfirmedMatch(ctx.data.transactions, { type, category, date });
    if (type === "income" && source) return findAutoConfirmedMatch(ctx.data.transactions, { type, incomeSource: source, date });
    return null;
  }, [editing, matched, type, ctx, category, source, date]);
  const matchedLabel = matched ? matched.memo || (matched.type === "income" ? INCOME_SOURCE_LABELS[matched.incomeSource ?? "other"] : EXPENSE_CATEGORY_LABELS[matched.category ?? "other"]) : "";

  const buildInput = (): TransactionInput | null => {
    if (!amount || amount <= 0 || !isValidISODate(date) || !accountId) return null;
    const h = hours.trim() === "" ? null : Number(hours);
    const base = { type, amount, date, accountId, memo };
    if (type === "expense") {
      if (!category) return null;
      return { ...base, category, businessSource: business ? "uber_eats" : null };
    }
    if (type === "income") {
      if (!source) return null;
      return { ...base, incomeSource: source, incomeKind: kind ?? DEFAULT_KIND_BY_SOURCE[source], hours: h !== null && Number.isFinite(h) ? h : null, withheld };
    }
    if (!toAccountId) return null;
    return { ...base, toAccountId };
  };

  const input = buildInput();
  const inputKey = JSON.stringify(input);

  // 入力内容を登録した場合の影響（保存前にプレビュー）
  const impact = React.useMemo<ImpactRow[]>(() => {
    if (!ctx || !input) return [];
    const { data, snapshot: before, today } = ctx;
    const replaceId = editing ? initial!.id : linkPlanned && matched ? matched.id : null;
    const draft = makeTransaction({
      ...(replaceId ? data.transactions.find((t) => t.id === replaceId) : {}),
      ...input,
      id: replaceId ?? "__draft__",
      status: "confirmed",
    } as Transaction);
    const txs = replaceId ? data.transactions.map((t) => (t.id === replaceId ? draft : t)) : [...data.transactions, draft];
    const after: Snapshot = computeSnapshot({ ...data, transactions: txs }, today);
    const rows: ImpactRow[] = [];
    const curMonth = monthOf(today);
    if (monthOf(input.date) === curMonth) {
      for (const k of DAILY_BUDGET_KEYS) {
        const label = DAILY_BUDGET_SHORT_LABELS[k];
        rows.push({ label: `${label}：今日あと使える`, before: before.daily[k].todayRemaining, after: after.daily[k].todayRemaining, higherIsBetter: true });
        if (input.date !== today)
          rows.push({ label: `今月の残り${label}`, before: before.daily[k].monthRemaining, after: after.daily[k].monthRemaining, higherIsBetter: true });
      }
      rows.push({ label: "今月の自由に使えるお金", before: before.budget.freeToSpend, after: after.budget.freeToSpend, higherIsBetter: true });
      rows.push({ label: "今月の貯金額", before: before.budget.summary.net, after: after.budget.summary.net, higherIsBetter: true });
      rows.push({ label: "今月あと稼ぐ必要がある額", before: before.earnings.remaining, after: after.earnings.remaining, higherIsBetter: false });
    } else {
      const m = monthOf(input.date);
      rows.push({
        label: `${monthNumber(m)}月の貯金額`,
        before: summarizeMonth(data.transactions, m, data.settings).net,
        after: summarizeMonth(txs, m, data.settings).net,
        higherIsBetter: true,
      });
    }
    rows.push({ label: "現在の総資産", before: before.assets.total, after: after.assets.total, higherIsBetter: true });
    rows.push({ label: `${goalPeriodLabel(data.settings)}の貯金見込み`, before: before.forecast.total, after: after.forecast.total, higherIsBetter: true });
    if (input.type === "income" && after.thresholds[0]) {
      rows.push({ label: "年間収入（基準の計算方法）", before: before.thresholds[0].current, after: after.thresholds[0].current, higherIsBetter: false });
    }
    return rows.filter((r) => r.before !== r.after);
    // input は毎回新しいオブジェクトなので JSON で比較する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, inputKey, linkPlanned, matched, editing]);

  if (!ctx || !settings) return null;

  const reset = () => {
    setAmount(null);
    setMemo("");
    setHours("");
    setWithheld(null);
    setError(null);
    amountRef.current?.focus();
  };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!amount || amount <= 0) return setError("金額を入力してください");
    if (type === "expense" && !category) return setError("カテゴリーを選んでください");
    if (type === "income" && !source) return setError("収入源を選んでください");
    if (type === "transfer" && (!toAccountId || toAccountId === accountId)) return setError("移動元と移動先の口座を選んでください");
    const inp = buildInput();
    if (!inp) return setError("入力内容を確認してください");
    setSaving(true);
    try {
      let tx: Transaction | null = null;
      if (editing) {
        if (initial!.status === "planned") tx = await confirmPlanned(initial!.id, inp);
        else await updateTransaction(initial!.id, inp);
        toast.success("更新しました");
      } else if (linkPlanned && matched) {
        tx = await confirmPlanned(matched.id, inp);
        toast.success(matched.type === "income" ? `予定収入「${matchedLabel}」を受け取り済みにしました` : `予定支出「${matchedLabel}」を支払済みにしました`);
      } else {
        tx = await addTransaction(inp);
        toast.success(type === "income" ? "収入を登録しました" : type === "expense" ? "支出を登録しました" : "口座間の移動を登録しました");
      }
      onSaved?.({ tx, impact });
      if (!editing) reset();
    } catch (err) {
      setError(err instanceof ValidationError ? err.message : "保存できませんでした");
      console.error(err);
    } finally {
      setSaving(false);
    }
  };

  const accountSelect = (value: string, onChange: (v: string) => void, id: string, label: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="選択" />
        </SelectTrigger>
        <SelectContent>
          {accounts.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
              <span className="text-muted-foreground ml-1 text-xs">（{ACCOUNT_KIND_LABELS[a.kind]}）</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <form onSubmit={save} className="space-y-4" data-testid="transaction-form">
      {/* 種類 */}
      {!(editing && initial?.status === "planned") && (
        <div className="bg-muted grid grid-cols-3 rounded-lg p-1" role="radiogroup" aria-label="種類">
          {(
            [
              ["expense", "支出", Minus],
              ["income", "収入", Plus],
              ["transfer", "口座間移動", ArrowRightLeft],
            ] as const
          ).map(([t, label, Icon]) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              onClick={() => {
                setType(t);
                setError(null);
                // 種類を変えたら、その種類の既定の口座に戻す
                setAccountId("");
                setToAccountId("");
              }}
              className={cn(
                "flex h-9 items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors",
                type === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      )}

      {/* 金額 */}
      <div>
        <Label htmlFor="amount" className="sr-only">
          金額
        </Label>
        <AmountInput
          id="amount"
          ref={amountRef}
          size="lg"
          value={amount}
          onChange={setAmount}
          placeholder="0"
          autoFocus={autoFocusAmount}
          aria-invalid={!!error && !amount}
        />
      </div>

      {/* カテゴリー / 収入源 */}
      {type === "expense" && (
        <fieldset>
          <legend className="mb-2 text-xs font-medium">カテゴリー</legend>
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_CATEGORY_ORDER.map((c) => {
              const Icon = CATEGORY_ICONS[c];
              const active = category === c;
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(c)}
                  className={cn(
                    "flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border px-0.5 py-2 text-[11px] leading-tight transition-colors",
                    active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  <span className="text-center">{EXPENSE_CATEGORY_LABELS[c]}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {type === "income" && (
        <fieldset>
          <legend className="mb-2 text-xs font-medium">収入源</legend>
          <div className="grid grid-cols-5 gap-1.5">
            {INCOME_SOURCES.map((s) => {
              const Icon = SOURCE_ICONS[s];
              const active = source === s;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseSource(s)}
                  className={cn(
                    "flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border px-0.5 py-2 text-[11px] leading-tight transition-colors",
                    active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  <span className="text-center">{INCOME_SOURCE_LABELS[s]}</span>
                </button>
              );
            })}
          </div>
          {source === "allowance" && !amount && (
            <button type="button" className="text-primary mt-2 text-xs hover:underline" onClick={() => setAmount(settings.monthlyAllowance)}>
              いつもの仕送り（{yen(settings.monthlyAllowance)}）を入力
            </button>
          )}
        </fieldset>
      )}

      {/* 予定との照合 */}
      {matched && (
        <label className="bg-info-soft flex items-start gap-3 rounded-lg p-3 text-sm">
          <Link2 className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="flex-1">
            {formatDateJa(matched.date)}の{matched.type === "income" ? "予定収入" : "予定支出"}「{matchedLabel}」（{yen(matched.amount)}）の
            {matched.type === "income" ? "受け取り" : "支払い"}として記録する
            <span className="text-muted-foreground block text-xs">オンにすると予定を実績に切り替えるため、二重に計上されません。</span>
          </span>
          <Switch checked={linkPlanned} onCheckedChange={setLinkPlanned} aria-label="予定の実績として記録" />
        </label>
      )}

      {autoDone && (
        <p className="bg-warning-soft rounded-lg p-3 text-sm" role="status">
          「{autoDone.memo || (autoDone.type === "income" ? INCOME_SOURCE_LABELS[autoDone.incomeSource ?? "other"] : EXPENSE_CATEGORY_LABELS[autoDone.category ?? "other"])}」
          {yen(autoDone.amount)}は{formatDateJa(autoDone.date)}に予定額で自動確定済みです。同じものなら新しく登録せず、取引履歴でその記録の金額を直してください。
        </p>
      )}

      {/* 日付・口座 */}
      <div className={cn("grid gap-3", type === "transfer" ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
        <div className="grid gap-1.5">
          <Label htmlFor="date" className="text-xs">
            日付
          </Label>
          <Input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        {type === "transfer" ? (
          <>
            {accountSelect(accountId, setAccountId, "from", "移動元")}
            {accountSelect(toAccountId, setToAccountId, "to", "移動先")}
          </>
        ) : (
          accountSelect(accountId, setAccountId, "account", type === "income" ? "受取方法・口座" : "支払方法・口座")
        )}
      </div>

      {type === "income" && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="kind" className="text-xs">
              区分
            </Label>
            <Select value={kind ?? ""} onValueChange={(v) => setKind(v as IncomeKind)}>
              <SelectTrigger id="kind">
                <SelectValue placeholder="収入源を選ぶと自動設定" />
              </SelectTrigger>
              <SelectContent>
                {INCOME_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {INCOME_KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hours" className="text-xs">
              勤務時間（任意）
            </Label>
            <div className="relative">
              <Input
                id="hours"
                type="number"
                inputMode="decimal"
                step="0.25"
                min="0"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                placeholder="0"
                className="pr-10 text-right"
              />
              <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">時間</span>
            </div>
          </div>
        </div>
      )}

      {type === "expense" && category && !FIXED_CATS.includes(category) && (
        <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
          <span>
            Uber Eats の必要経費として記録
            <span className="text-muted-foreground block text-xs">ガソリン代など。生活予算から外し、業務委託の所得計算で差し引きます。</span>
          </span>
          <Switch checked={business} onCheckedChange={setBusiness} aria-label="Uber Eats の必要経費" />
        </label>
      )}

      <div className="grid gap-1.5">
        <Label htmlFor="memo" className="text-xs">
          メモ（任意）
        </Label>
        <Input id="memo" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder={type === "expense" ? "例：スーパー" : type === "income" ? "例：12月分" : ""} maxLength={200} />
      </div>

      {type === "income" && (
        <div>
          <button type="button" className="text-muted-foreground flex items-center gap-1 text-xs hover:underline" onClick={() => setShowDetail((v) => !v)} aria-expanded={showDetail}>
            <ChevronDown className={cn("size-3.5 transition-transform", showDetail && "rotate-180")} aria-hidden />
            源泉徴収などの差引額（任意）
          </button>
          {showDetail && (
            <div className="mt-2 grid gap-1.5">
              <AmountInput aria-label="源泉徴収などの差引額" value={withheld} onChange={setWithheld} placeholder="0" />
              <p className="text-muted-foreground text-xs">
                手取りを金額に入力し、ここに差し引かれた額を入れると、年間収入は額面（{yen((amount ?? 0) + (withheld ?? 0))}）で集計します。
              </p>
            </div>
          )}
        </div>
      )}

      {impact.length > 0 && <ImpactPreview rows={impact} title={editing ? "変更した場合の影響" : "登録した場合の影響"} />}

      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}

      <Button type="submit" size="lg" className="w-full" disabled={saving}>
        <Check aria-hidden />
        {editing ? (initial?.status === "planned" ? (initial.type === "income" ? "受け取り済みにする" : "支払済みにする") : "変更を保存") : "登録する"}
      </Button>
      {date && date !== ctx.today && isValidISODate(date) && (
        <p className="text-muted-foreground -mt-2 text-center text-xs">{formatDateJa(date, true)}の記録として保存します</p>
      )}
    </form>
  );
}

export function ImpactPreview({ rows, title }: { rows: ImpactRow[]; title: string }) {
  return (
    <div className="bg-muted/60 rounded-lg p-3" data-testid="impact-preview" aria-live="polite">
      <p className="text-muted-foreground mb-1.5 text-xs font-medium">{title}</p>
      <ul className="space-y-1">
        {rows.map((r) => {
          const diff = r.after - r.before;
          const good = r.higherIsBetter ? diff > 0 : diff < 0;
          return (
            <li key={r.label} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">{r.label}</span>
              <span className="num flex items-center gap-1.5">
                <span className="text-muted-foreground">{yen(r.before)}</span>
                <ArrowRight className="text-muted-foreground size-3" aria-label="から" />
                <span className="font-semibold">{yen(r.after)}</span>
                <span className={cn("text-xs", good ? "text-positive" : "text-warning")}>({signedYen(diff)})</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
