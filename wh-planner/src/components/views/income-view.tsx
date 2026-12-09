"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, Info, Pencil, Plus, Trash2 } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile, Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { ThresholdChart } from "@/components/charts/threshold-chart";
import { annualIncome, thresholdStatus, type ThresholdStatus } from "@/lib/calc/annual";
import { formatMonthJa, makeMonth, monthNumber, monthOf, monthRange, yearOf } from "@/lib/calc/dates";
import { DEFAULT_THRESHOLD_AMOUNT, DISCLAIMER_DEPENDENT, THRESHOLD_BASIS_LABELS } from "@/lib/constants";
import type { IncomeThreshold, Settings, ThresholdBasis } from "@/lib/types";
import { newId } from "@/lib/defaults";
import { pct, yen } from "@/lib/format";
import { updateSettings } from "@/lib/db/repo";
import { cn } from "@/lib/utils";

const BASES = Object.keys(THRESHOLD_BASIS_LABELS) as ThresholdBasis[];

function projectionSeries(st: ThresholdStatus, year: number, today: string) {
  if (st.projected === null || year !== yearOf(today)) return [];
  const curIdx = monthNumber(monthOf(today)) - 1;
  const start = st.cumulative[curIdx]?.value ?? st.current;
  const out = [{ month: makeMonth(year, curIdx + 1), value: start }];
  if (curIdx === 11) {
    out[0] = { month: makeMonth(year, 12), value: st.projected };
    return out;
  }
  for (let i = curIdx + 1; i < 12; i++) {
    out.push({ month: makeMonth(year, i + 1), value: Math.round(start + ((st.projected - start) * (i - curIdx)) / (11 - curIdx)) });
  }
  return out;
}

function ThresholdCard({ st, year, today, onEdit }: { st: ThresholdStatus; year: number; today: string; onEdit: () => void }) {
  const over = st.remaining < 0;
  const near = !over && st.ratio >= 0.8;
  const tone = over ? "destructive" : near ? "warning" : "primary";
  const isCurrentYear = year === yearOf(today);
  return (
    <Card data-testid="threshold-card">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate">{st.threshold.name}</CardTitle>
            <CardDescription>
              基準額 {yen(st.threshold.amount)}・{THRESHOLD_BASIS_LABELS[st.threshold.basis]}
            </CardDescription>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={`${st.threshold.name}を編集`}>
            <Pencil />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="num text-2xl font-bold" data-testid="threshold-current">
              {yen(st.current)}
            </span>
            <span className="text-muted-foreground num text-sm">{pct(st.ratio)}</span>
          </div>
          <Progress className="mt-2" value={st.ratio * 100} tone={tone} aria-label={`${st.threshold.name}の達成率`} />
          <p className={cn("mt-2 flex items-center gap-1.5 text-sm", over ? "text-destructive" : near ? "text-warning" : "text-muted-foreground")}>
            {(over || near) && <AlertTriangle className="size-4 shrink-0" aria-hidden />}
            {over ? `基準額を ${yen(-st.remaining)} 上回っています` : `基準額まであと ${yen(st.remaining)}`}
          </p>
        </div>
        <div className="divide-y text-sm">
          {isCurrentYear && st.projected !== null && (
            <Row label="今のペースでの年間見込み" value={yen(st.projected)} tone={st.projected > st.threshold.amount ? "warning" : "default"} />
          )}
          {isCurrentYear && st.projected === null && <Row label="年間見込み" value="丸1か月分の記録後に表示" tone="muted" />}
          {isCurrentYear && st.crossingMonth && <Row label="基準額を超えそうな時期" value={formatMonthJa(st.crossingMonth)} tone="warning" />}
          {isCurrentYear && st.monthlyRoom !== null && (
            <Row label="基準内に収める月平均（今月以降）" value={yen(st.monthlyRoom)} hint="残りの月で平均してこの額までなら基準額を超えません" />
          )}
        </div>
        <ThresholdChart
          months={monthRange(makeMonth(year, 1), makeMonth(year, 12))}
          cumulative={st.cumulative}
          projection={projectionSeries(st, year, today)}
          threshold={st.threshold.amount}
        />
        {st.threshold.note && <p className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">{st.threshold.note}</p>}
      </CardContent>
    </Card>
  );
}

export function IncomeView() {
  const ctx = useReadyData();
  const [year, setYear] = React.useState<number | null>(null);
  const [editing, setEditing] = React.useState<IncomeThreshold | "new" | null>(null);
  if (!ctx) return null;
  const { data, today } = ctx;
  const { settings } = data;
  const y = year ?? yearOf(today);
  const years = Array.from(
    new Set([
      yearOf(today),
      yearOf(today) + 1,
      ...data.transactions.filter((t) => t.deletedAt === null).map((t) => yearOf(t.date)),
      ...Object.keys(settings.annualIncomeAdjustments).map(Number),
    ]),
  ).sort((a, b) => b - a);
  const annual = annualIncome(settings, data.transactions, y);
  const statuses = settings.incomeThresholds.map((t) => thresholdStatus(settings, annual, t, today));

  return (
    <div>
      <PageHeader
        title="年間収入・扶養の目安"
        description="1月〜12月の収入を、給与・業務委託・仕送りに分けて集計します。"
        actions={
          <Select value={String(y)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-32" aria-label="年を選択">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((yy) => (
                <SelectItem key={yy} value={String(yy)}>
                  {yy}年
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <div className="bg-info-soft text-foreground mb-5 flex gap-2.5 rounded-lg border p-3 text-xs leading-relaxed" role="note">
        <Info className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{DISCLAIMER_DEPENDENT}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="給与収入（額面）" value={yen(annual.salary)} sub="漁港・アルバイトなど" testId="annual-salary" />
        <StatTile label="業務委託の売上" value={yen(annual.contractRevenue)} sub={`必要経費 ${yen(annual.contractExpenses)}`} testId="annual-contract" />
        <StatTile label="業務委託の所得" value={yen(annual.contractIncome)} sub="売上 − 必要経費" />
        <StatTile label="仕送り" value={yen(annual.allowance)} sub="収入基準の計算には含めません" tone="muted" />
      </div>

      <SectionTitle
        aside={
          <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Plus /> 基準を追加
          </Button>
        }
      >
        設定した基準額との比較
      </SectionTitle>
      {statuses.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-6 text-center text-sm">
            比較する基準額がありません。「基準を追加」から設定できます。
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {statuses.map((st) => (
            <ThresholdCard key={st.threshold.id} st={st} year={y} today={today} onEdit={() => setEditing(st.threshold)} />
          ))}
        </div>
      )}

      <SectionTitle aside={<Link href="/analysis/" className="text-primary text-sm hover:underline">収入源ごとの分析</Link>}>
        {y}年の月別収入
      </SectionTitle>
      <Card className="py-2">
        <CardContent className="overflow-x-auto px-2 sm:px-4">
          <Table className="num">
            <TableHeader>
              <TableRow>
                <TableHead>月</TableHead>
                <TableHead className="text-right">給与（額面）</TableHead>
                <TableHead className="text-right">業務委託 売上</TableHead>
                <TableHead className="text-right">必要経費</TableHead>
                <TableHead className="text-right">仕送り</TableHead>
                <TableHead className="text-right">その他</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(annual.adjustment.salary > 0 || annual.adjustment.contractRevenue > 0 || annual.adjustment.contractExpenses > 0) && (
                <TableRow>
                  <TableCell className="text-muted-foreground">記録前（手入力）</TableCell>
                  <TableCell className="text-right">{yen(annual.adjustment.salary)}</TableCell>
                  <TableCell className="text-right">{yen(annual.adjustment.contractRevenue)}</TableCell>
                  <TableCell className="text-right">{yen(annual.adjustment.contractExpenses)}</TableCell>
                  <TableCell className="text-right">—</TableCell>
                  <TableCell className="text-right">—</TableCell>
                </TableRow>
              )}
              {annual.rows.map((r) => (
                <TableRow key={r.month}>
                  <TableCell>{monthNumber(r.month)}月</TableCell>
                  <TableCell className="text-right">{yen(r.salary)}</TableCell>
                  <TableCell className="text-right">{yen(r.contractRevenue)}</TableCell>
                  <TableCell className="text-right">{yen(r.contractExpenses)}</TableCell>
                  <TableCell className="text-right">{yen(r.allowance)}</TableCell>
                  <TableCell className="text-right">{yen(r.otherIncome)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>合計</TableCell>
                <TableCell className="text-right">{yen(annual.salary)}</TableCell>
                <TableCell className="text-right">{yen(annual.contractRevenue)}</TableCell>
                <TableCell className="text-right">{yen(annual.contractExpenses)}</TableCell>
                <TableCell className="text-right">{yen(annual.allowance)}</TableCell>
                <TableCell className="text-right">{yen(annual.otherIncome)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <p className="text-muted-foreground px-2 pt-3 pb-1 text-xs leading-relaxed">
            給与は源泉徴収などで差し引かれた額を含む額面で集計しています（収入の登録時に「天引き額」を入力した場合）。
          </p>
        </CardContent>
      </Card>

      <AdjustmentForm key={y} year={y} settings={settings} />

      <ThresholdDialog
        key={editing === null ? "closed" : editing === "new" ? "new" : editing.id}
        open={editing !== null}
        threshold={editing === "new" ? null : editing}
        settings={settings}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

function AdjustmentForm({ year, settings }: { year: number; settings: Settings }) {
  const cur = settings.annualIncomeAdjustments[String(year)];
  const [salary, setSalary] = React.useState<number | null>(cur?.salary ?? null);
  const [revenue, setRevenue] = React.useState<number | null>(cur?.contractRevenue ?? null);
  const [expenses, setExpenses] = React.useState<number | null>(cur?.contractExpenses ?? null);
  const save = async () => {
    const next = { ...settings.annualIncomeAdjustments };
    const adj = { salary: salary ?? 0, contractRevenue: revenue ?? 0, contractExpenses: expenses ?? 0 };
    if (adj.salary === 0 && adj.contractRevenue === 0 && adj.contractExpenses === 0) delete next[String(year)];
    else next[String(year)] = adj;
    await updateSettings({ annualIncomeAdjustments: next });
    toast.success(`${year}年の記録前の収入を保存しました`);
  };
  return (
    <Card className="mt-5">
      <CardHeader>
        <CardTitle>アプリを使う前の収入（{year}年）</CardTitle>
        <CardDescription>
          {year}年の1月からこのアプリで記録していない場合、記録前の分をここに入力すると年間収入に加算します。給与明細や業務委託の売上履歴を見て入力してください。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="給与収入（額面）" htmlFor="adj-salary">
            <AmountInput id="adj-salary" value={salary} onChange={setSalary} placeholder="0" />
          </Field>
          <Field label="業務委託の売上" htmlFor="adj-rev">
            <AmountInput id="adj-rev" value={revenue} onChange={setRevenue} placeholder="0" />
          </Field>
          <Field label="業務委託の必要経費" htmlFor="adj-exp">
            <AmountInput id="adj-exp" value={expenses} onChange={setExpenses} placeholder="0" />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <Button onClick={save}>保存</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ThresholdDialog({
  open,
  threshold,
  settings,
  onClose,
}: {
  open: boolean;
  threshold: IncomeThreshold | null;
  settings: Settings;
  onClose: () => void;
}) {
  // 開くたびに key で作り直されるので、初期値は props から決める
  const [name, setName] = React.useState(threshold?.name ?? "");
  const [amount, setAmount] = React.useState<number | null>(threshold?.amount ?? DEFAULT_THRESHOLD_AMOUNT);
  const [basis, setBasis] = React.useState<ThresholdBasis>(threshold?.basis ?? "salary_plus_contract_income");
  const [note, setNote] = React.useState(threshold?.note ?? "");

  const save = async () => {
    if (!name.trim()) return toast.error("名前を入力してください");
    if (amount === null || amount <= 0) return toast.error("基準額を入力してください");
    const item: IncomeThreshold = { id: threshold?.id ?? newId(), name: name.trim(), amount, basis, note: note.trim() };
    const list = threshold
      ? settings.incomeThresholds.map((t) => (t.id === threshold.id ? item : t))
      : [...settings.incomeThresholds, item];
    await updateSettings({ incomeThresholds: list });
    toast.success("基準額を保存しました");
    onClose();
  };
  const remove = async () => {
    if (!threshold) return;
    await updateSettings({ incomeThresholds: settings.incomeThresholds.filter((t) => t.id !== threshold.id) });
    toast("基準を削除しました");
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{threshold ? "基準額を編集" : "基準額を追加"}</DialogTitle>
          <DialogDescription>
            税法上の扶養と健康保険上の扶養など、確認したい基準ごとに追加できます。金額と計算方法は最新の条件を確認して設定してください。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="名前" htmlFor="th-name">
            <Input id="th-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例：税法上の扶養（参考）" />
          </Field>
          <Field label="基準額（年額）" htmlFor="th-amount">
            <AmountInput id="th-amount" value={amount} onChange={setAmount} />
          </Field>
          <Field label="計算方法" htmlFor="th-basis" hint="業務委託（Uber Eats など）を売上で見るか、経費を引いた所得で見るかは基準によって異なります。">
            <Select value={basis} onValueChange={(v) => setBasis(v as ThresholdBasis)}>
              <SelectTrigger id="th-basis" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BASES.map((b) => (
                  <SelectItem key={b} value={b}>
                    {THRESHOLD_BASIS_LABELS[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="メモ（確認した日付や出典など）" htmlFor="th-note">
            <Textarea id="th-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
          </Field>
        </div>
        <DialogFooter className="sm:justify-between">
          {threshold ? (
            <Button variant="ghost" className="text-destructive" onClick={remove}>
              <Trash2 /> 削除
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              キャンセル
            </Button>
            <Button onClick={save}>保存</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
