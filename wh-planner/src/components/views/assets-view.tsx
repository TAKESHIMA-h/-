"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeftRight, Banknote, Building2, CreditCard, Pencil, PiggyBank, Plus, Scale, Trash2, Wallet } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatTile, Row } from "@/components/common/stat";
import { AmountInput } from "@/components/common/amount-input";
import { Field } from "@/components/common/field";
import { useChartTheme, axisTick } from "@/components/charts/theme";
import { ChartTooltip, Legend, TableView } from "@/components/charts/chart-tooltip";
import { ACCOUNT_KIND_LABELS } from "@/lib/constants";
import { ACCOUNT_KINDS, type Account, type AccountKind, type Fund } from "@/lib/types";
import { assetHistory } from "@/lib/calc/projection";
import { maxAllocatable } from "@/lib/calc/funds";
import { formatMonthJa, monthNumber, yearOf } from "@/lib/calc/dates";
import { axisYen, pct, signedYen, yen } from "@/lib/format";
import {
  addAccount,
  addFund,
  adjustAccountBalance,
  deleteAccount,
  deleteFund,
  setFundAllocation,
  updateAccount,
  updateFund,
  ValidationError,
} from "@/lib/db/repo";
import { cn } from "@/lib/utils";

const KIND_ICONS: Record<AccountKind, React.ComponentType<{ className?: string }>> = {
  cash: Banknote,
  bank_main: Building2,
  bank_savings: PiggyBank,
  cashless: CreditCard,
  other: Wallet,
};

function errMsg(e: unknown) {
  return e instanceof ValidationError ? e.message : "保存できませんでした";
}

export function AssetsView() {
  const ctx = useReadyData();
  const [accountDialog, setAccountDialog] = React.useState<Account | "new" | null>(null);
  const [adjusting, setAdjusting] = React.useState<Account | null>(null);
  const [fundDialog, setFundDialog] = React.useState<Fund | "new" | null>(null);
  const [showArchived, setShowArchived] = React.useState(false);
  if (!ctx) return null;
  const { data, snapshot: s, today } = ctx;
  const a = s.assets;
  const f = s.funds;
  const accounts = data.accounts.filter((x) => x.deletedAt === null).sort((x, y) => x.sortOrder - y.sortOrder);
  const active = accounts.filter((x) => !x.archived);
  const archived = accounts.filter((x) => x.archived);
  const history = assetHistory(data.settings, data.accounts, data.transactions, today);

  return (
    <div>
      <PageHeader
        title="資産・口座"
        description="口座間の移動は収入・支出に含めず、残高だけを動かします。"
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/add/?type=transfer">
              <ArrowLeftRight /> 口座間の移動
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="総資産" value={yen(a.total)} sub="すべての口座の合計" testId="assets-total" />
        <StatTile
          label="貯金額"
          value={yen(a.savings)}
          sub={a.savingsAccountsDefined ? "「貯金」に設定した口座の合計" : "貯金用の口座が未設定です"}
          tone={a.savingsAccountsDefined ? "default" : "warning"}
          testId="assets-savings"
        />
        <StatTile
          className="col-span-2 lg:col-span-1"
          label="目的に割り当てていない貯金"
          value={yen(Math.max(0, f.unallocated))}
          sub={f.overAllocated > 0 ? `割当が貯金額を ${yen(f.overAllocated)} 超えています` : `割当済み ${yen(f.allocatedTotal)}`}
          tone={f.overAllocated > 0 ? "warning" : "default"}
        />
      </div>

      <SectionTitle
        aside={
          <Button variant="outline" size="sm" onClick={() => setAccountDialog("new")}>
            <Plus /> 口座を追加
          </Button>
        }
      >
        口座別の残高
      </SectionTitle>
      <Card className="py-1">
        <CardContent className="divide-y px-0">
          {active.map((acc) => (
            <AccountRow key={acc.id} acc={acc} balance={a.byAccount[acc.id] ?? 0} onEdit={() => setAccountDialog(acc)} onAdjust={() => setAdjusting(acc)} />
          ))}
          {active.length === 0 && <p className="text-muted-foreground px-4 py-6 text-center text-sm">口座がありません</p>}
        </CardContent>
      </Card>
      {archived.length > 0 && (
        <div className="mt-3">
          <Button variant="ghost" size="sm" onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? "非表示の口座を隠す" : `非表示の口座（${archived.length}件）を表示`}
          </Button>
          {showArchived && (
            <Card className="mt-2 py-1">
              <CardContent className="divide-y px-0">
                {archived.map((acc) => (
                  <AccountRow key={acc.id} acc={acc} balance={a.byAccount[acc.id] ?? 0} onEdit={() => setAccountDialog(acc)} onAdjust={() => setAdjusting(acc)} />
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <SectionTitle
        aside={
          <Button variant="outline" size="sm" onClick={() => setFundDialog("new")}>
            <Plus /> 目的を追加
          </Button>
        }
      >
        目的別の資金
      </SectionTitle>
      <Card>
        <CardHeader>
          <CardDescription>
            貯金額（{yen(a.savings)}）を目的ごとに割り当てます。同じお金を複数の目的に重複して数えないよう、割当の合計は貯金額までです。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {f.overAllocated > 0 && (
            <p className="text-warning flex items-start gap-1.5 text-sm" role="alert">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              貯金額が減ったため、割当の合計が {yen(f.overAllocated)} 超えています。どこかの割当を減らしてください。
            </p>
          )}
          <ul className="space-y-4" data-testid="fund-list">
            {f.lines.map((l) => (
              <li key={l.fund.id}>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">{l.fund.name}</span>
                  <div className="flex items-center gap-1">
                    <span className="num text-sm">
                      {yen(l.fund.allocated)}
                      {l.fund.target > 0 && <span className="text-muted-foreground"> / {yen(l.fund.target)}</span>}
                    </span>
                    <Button variant="ghost" size="icon-sm" onClick={() => setFundDialog(l.fund)} aria-label={`${l.fund.name}を編集`}>
                      <Pencil />
                    </Button>
                  </div>
                </div>
                {l.progress !== null && (
                  <>
                    <Progress className="mt-1.5" value={l.progress * 100} tone={l.progress >= 1 ? "positive" : "primary"} aria-label={`${l.fund.name}の割当率`} />
                    <p className="text-muted-foreground num mt-1 text-xs">
                      {l.progress >= 1 ? "目標額に達しています" : `目標まであと ${yen(l.remaining)}（${pct(l.progress)}）`}
                    </p>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="divide-y border-t pt-1 text-sm">
            <Row label="割当の合計" value={yen(f.allocatedTotal)} />
            <Row label="割り当てていない貯金" value={yen(f.unallocated)} tone={f.unallocated < 0 ? "warning" : "default"} strong />
            <Row label="目標額の合計" value={yen(f.targetTotal)} tone="muted" />
          </div>
        </CardContent>
      </Card>

      {history.length >= 2 && <AssetHistory history={history} />}

      <AccountDialog
        key={accountDialog === null ? "closed" : accountDialog === "new" ? "new" : accountDialog.id}
        open={accountDialog !== null} account={accountDialog === "new" ? null : accountDialog} today={today} onClose={() => setAccountDialog(null)} />
      <AdjustDialog key={adjusting?.id ?? "closed"} account={adjusting} balance={adjusting ? (a.byAccount[adjusting.id] ?? 0) : 0} today={today} onClose={() => setAdjusting(null)} />
      <FundDialog
        key={fundDialog === null ? "closed" : fundDialog === "new" ? "new" : fundDialog.id}
        open={fundDialog !== null}
        fund={fundDialog === "new" ? null : fundDialog}
        max={fundDialog && fundDialog !== "new" ? maxAllocatable(data.funds, fundDialog.id, a.savings) : 0}
        today={today}
        onClose={() => setFundDialog(null)}
      />
    </div>
  );
}

function AccountRow({ acc, balance, onEdit, onAdjust }: { acc: Account; balance: number; onEdit: () => void; onAdjust: () => void }) {
  const Icon = KIND_ICONS[acc.kind];
  return (
    <div className="flex items-center gap-3 px-4 py-3" data-testid="account-row">
      <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-full">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{acc.name}</span>
          {acc.isSavings && <Badge variant="positive">貯金</Badge>}
          {acc.archived && <Badge variant="outline">非表示</Badge>}
        </div>
        <span className="text-muted-foreground text-xs">{ACCOUNT_KIND_LABELS[acc.kind]}</span>
      </div>
      <span className={cn("num text-right font-semibold", balance < 0 && "text-warning")}>{yen(balance)}</span>
      <div className="flex">
        <Button variant="ghost" size="icon-sm" onClick={onAdjust} aria-label={`${acc.name}の残高を実際の額に合わせる`} title="残高を合わせる">
          <Scale />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label={`${acc.name}を編集`} title="編集">
          <Pencil />
        </Button>
      </div>
    </div>
  );
}

function AssetHistory({ history }: { history: { month: string; total: number; savings: number }[] }) {
  const c = useChartTheme();
  const fmt = (m: string | number) => `${monthNumber(String(m))}月`;
  return (
    <>
      <SectionTitle>資産の推移（各月末時点）</SectionTitle>
      <Card>
        <CardContent>
          <Legend
            items={[
              { label: "総資産", color: c.plan },
              { label: "貯金額", color: c.main },
            ]}
          />
          <div className="mt-2 h-52" role="img" aria-label="総資産と貯金額の月末推移のグラフ。詳細は下の表で確認できます">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={c.grid} vertical={false} />
                <XAxis dataKey="month" tickFormatter={fmt} tick={axisTick(c.text)} axisLine={{ stroke: c.axis }} tickLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tickFormatter={axisYen} tick={axisTick(c.text)} axisLine={false} tickLine={false} width={44} />
                <Tooltip content={<ChartTooltip labelFormatter={(l) => `${yearOf(String(l))}年${fmt(l)}`} />} />
                <Line dataKey="total" name="総資産" stroke={c.plan} strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line dataKey="savings" name="貯金額" stroke={c.main} strokeWidth={2} dot={{ r: 3, fill: c.main, stroke: c.surface, strokeWidth: 2 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <TableView>
            <Table className="num">
              <TableHeader>
                <TableRow>
                  <TableHead>月</TableHead>
                  <TableHead className="text-right">総資産</TableHead>
                  <TableHead className="text-right">貯金額</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.month}>
                    <TableCell>{formatMonthJa(h.month)}</TableCell>
                    <TableCell className="text-right">{yen(h.total)}</TableCell>
                    <TableCell className="text-right">{yen(h.savings)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableView>
        </CardContent>
      </Card>
    </>
  );
}

function AccountDialog({ open, account, today, onClose }: { open: boolean; account: Account | null; today: string; onClose: () => void }) {
  const [name, setName] = React.useState(account?.name ?? "");
  const [kind, setKind] = React.useState<AccountKind>(account?.kind ?? "bank_main");
  const [balance, setBalance] = React.useState<number | null>(null);
  const [isSavings, setIsSavings] = React.useState(account?.isSavings ?? false);

  const save = async () => {
    try {
      if (account) {
        await updateAccount(account.id, { name, kind, isSavings });
        toast.success("口座を更新しました");
      } else {
        await addAccount({ name, kind, openingBalance: balance ?? 0, openingDate: today, isSavings });
        toast.success("口座を追加しました");
      }
      onClose();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const toggleArchive = async () => {
    if (!account) return;
    await updateAccount(account.id, { archived: !account.archived });
    toast(account.archived ? "口座を再表示しました" : "口座を非表示にしました");
    onClose();
  };
  const remove = async () => {
    if (!account) return;
    const r = await deleteAccount(account.id);
    toast(r === "archived" ? "記録がある口座のため、削除せず非表示にしました" : "口座を削除しました");
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{account ? "口座を編集" : "口座を追加"}</DialogTitle>
          <DialogDescription>{account ? "残高を直すときは「残高を合わせる」を使ってください。" : "今日時点の残高を入力します。"}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="口座名" htmlFor="acc-name">
            <Input id="acc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例：ゆうちょ銀行" />
          </Field>
          <Field label="種類" htmlFor="acc-kind">
            <Select value={kind} onValueChange={(v) => setKind(v as AccountKind)}>
              <SelectTrigger id="acc-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCOUNT_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {ACCOUNT_KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {!account && (
            <Field label="今日時点の残高" htmlFor="acc-balance">
              <AmountInput id="acc-balance" value={balance} onChange={setBalance} placeholder="0" />
            </Field>
          )}
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <span>
              <span className="block text-sm font-medium">貯金として数える</span>
              <span className="text-muted-foreground block text-xs">ダッシュボードの「現在の貯金額」と目的別資金の対象になります</span>
            </span>
            <Switch checked={isSavings} onCheckedChange={setIsSavings} aria-label="貯金として数える" />
          </label>
        </div>
        <DialogFooter className="sm:justify-between">
          {account ? (
            <div className="flex gap-1">
              <Button variant="ghost" onClick={toggleArchive}>
                {account.archived ? "再表示" : "非表示にする"}
              </Button>
              <Button variant="ghost" className="text-destructive" onClick={remove}>
                <Trash2 /> 削除
              </Button>
            </div>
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

function AdjustDialog({ account, balance, today, onClose }: { account: Account | null; balance: number; today: string; onClose: () => void }) {
  const [actual, setActual] = React.useState<number | null>(account ? balance : null);
  const diff = actual === null ? 0 : actual - balance;
  const save = async () => {
    if (!account || actual === null) return;
    try {
      const r = await adjustAccountBalance(account.id, actual, today);
      toast.success(r ? `残高を調整しました（${signedYen(diff)}）` : "残高は一致しています");
      onClose();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <Dialog open={account !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>残高を実際の額に合わせる</DialogTitle>
          <DialogDescription>
            {account?.name}の実際の残高を入力してください。差額は「残高調整」として記録し、収入・支出や貯金目標の計算には含めません。記録漏れがわかる場合は、先に収入・支出として登録するのがおすすめです。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Row label="アプリ上の残高" value={yen(balance)} />
          <Field label="実際の残高" htmlFor="adj-actual">
            <AmountInput id="adj-actual" value={actual} onChange={setActual} allowNegative size="lg" />
          </Field>
          <Row label="差額" value={signedYen(diff)} tone={diff === 0 ? "muted" : "default"} strong />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            キャンセル
          </Button>
          <Button onClick={save} disabled={actual === null}>
            残高を合わせる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FundDialog({ open, fund, max, today, onClose }: { open: boolean; fund: Fund | null; max: number; today: string; onClose: () => void }) {
  const [name, setName] = React.useState(fund?.name ?? "");
  const [target, setTarget] = React.useState<number | null>(fund?.target ?? null);
  const [allocated, setAllocated] = React.useState<number | null>(fund?.allocated ?? null);
  const over = fund && allocated !== null && allocated > max;

  const save = async () => {
    try {
      if (fund) {
        await updateFund(fund.id, { name, target: target ?? 0 });
        if ((allocated ?? 0) !== fund.allocated) await setFundAllocation(fund.id, allocated ?? 0, today);
        toast.success("目的別資金を更新しました");
      } else {
        await addFund(name, target ?? 0);
        toast.success("目的を追加しました。編集から貯金を割り当てられます");
      }
      onClose();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const remove = async () => {
    if (!fund) return;
    await deleteFund(fund.id);
    toast("目的を削除しました（割当は解除）");
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{fund ? "目的別資金を編集" : "目的を追加"}</DialogTitle>
          <DialogDescription>貯金額のうち、この目的に取っておく金額を決めます。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="名前" htmlFor="fund-name">
            <Input id="fund-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="例：引っ越し費用" />
          </Field>
          <Field label="目標額" htmlFor="fund-target" hint="0 または空欄なら目標なし">
            <AmountInput id="fund-target" value={target} onChange={setTarget} placeholder="0" />
          </Field>
          {fund && (
            <Field
              label="割り当てる額"
              htmlFor="fund-alloc"
              error={over ? `割り当てられるのは最大 ${yen(max)} です（他の目的に割当済みの分は重複して使えません）` : null}
              hint={`最大 ${yen(max)}（貯金額から他の目的への割当を引いた額）`}
            >
              <div className="flex gap-2">
                <AmountInput id="fund-alloc" className="flex-1" value={allocated} onChange={setAllocated} placeholder="0" aria-invalid={over || undefined} />
                <Button type="button" variant="outline" onClick={() => setAllocated(max)}>
                  最大
                </Button>
              </div>
            </Field>
          )}
        </div>
        <DialogFooter className="sm:justify-between">
          {fund ? (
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
            <Button onClick={save} disabled={!!over}>
              保存
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
