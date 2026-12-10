"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { FileUp, Lock, RotateCcw, Upload } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/common/field";
import { AccountSelect } from "@/components/common/account-select";
import { Row } from "@/components/common/stat";
import { EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { EXPENSE_CATEGORIES, INCOME_SOURCES, type ExpenseCategory, type IncomeSource } from "@/lib/types";
import {
  cashAccountOf,
  decideAction,
  decodeCsvBytes,
  findHeader,
  lastBalance,
  memoryKey,
  parseCsv,
  planImport,
  readStatements,
  type Classification,
  type ColumnMap,
  type ImportRow,
} from "@/lib/import/bank-csv";
import { formatDateJa } from "@/lib/calc/dates";
import { assetSummary } from "@/lib/calc/ledger";
import { adjustAccountBalance, importBankRows, ValidationError, type BankImportResult, type BankImportRow } from "@/lib/db/repo";
import { signedYen, yen } from "@/lib/format";
import { cn } from "@/lib/utils";

/** 長い選択肢を枠からはみ出さずに省略する */
const TRUNCATE = "min-w-0 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate";

interface Loaded {
  fileName: string;
  encoding: string;
  rows: string[][];
  headerRow: number;
  map: ColumnMap;
  detected: boolean;
}

/** 分類を1つの選択肢にまとめる（例: "e:rent" / "i:lalacoop" / "t"） */
const classValue = (c: Classification) => (c.type === "transfer" ? "t" : c.type === "income" ? `i:${c.incomeSource ?? "other"}` : `e:${c.category ?? "other"}`);
function parseClassValue(v: string): Classification {
  if (v === "t") return { type: "transfer", category: null, incomeSource: null, by: "keyword" };
  if (v.startsWith("i:")) return { type: "income", category: null, incomeSource: v.slice(2) as IncomeSource, by: "keyword" };
  return { type: "expense", category: v.slice(2) as ExpenseCategory, incomeSource: null, by: "keyword" };
}

export function ImportView() {
  const ctx = useReadyData();
  const [accountChoice, setAccountId] = React.useState<string>("");
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [rows, setRows] = React.useState<(ImportRow & { edited?: boolean })[] | null>(null);
  const [result, setResult] = React.useState<BankImportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  if (!ctx) return null;
  const { data, today } = ctx;
  const accounts = data.accounts.filter((a) => a.deletedAt === null && !a.archived);
  const accountId =
    accountChoice && accounts.some((a) => a.id === accountChoice)
      ? accountChoice
      : (accounts.find((a) => /ゆうちょ/.test(a.name))?.id ?? accounts.find((a) => a.kind === "bank_main")?.id ?? accounts[0]?.id ?? "");
  const cash = cashAccountOf(data.accounts);
  const parsed = loaded ? readStatements(loaded.rows, loaded.headerRow, loaded.map) : null;

  const buildPlan = (l: Loaded, acc: string) => {
    const r = readStatements(l.rows, l.headerRow, l.map);
    setRows(planImport(r.statements, acc, data));
    setResult(null);
  };

  const onFile = async (file: File) => {
    setError(null);
    setResult(null);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("ファイルが大きすぎます（5MBまで）");
      const { text, encoding } = decodeCsvBytes(await file.arrayBuffer());
      const csv = parseCsv(text);
      if (!csv.length) throw new Error("CSV の中身が空です");
      const h = findHeader(csv);
      const l: Loaded = {
        fileName: file.name,
        encoding: encoding === "utf-8" ? "UTF-8" : "Shift_JIS",
        rows: csv,
        headerRow: h?.headerRow ?? 0,
        map: h?.map ?? { date: 0, deposit: null, withdrawal: null, amount: null, description: [], balance: null },
        detected: !!h,
      };
      setLoaded(l);
      if (h) buildPlan(l, accountId);
      else setRows(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "読み込めませんでした");
      setLoaded(null);
      setRows(null);
    }
  };

  const setMap = (patch: Partial<ColumnMap> & { headerRow?: number }) => {
    if (!loaded) return;
    const { headerRow, ...m } = patch;
    const l = { ...loaded, headerRow: headerRow ?? loaded.headerRow, map: { ...loaded.map, ...m } };
    setLoaded(l);
    if (l.map.deposit !== null || l.map.withdrawal !== null || l.map.amount !== null) buildPlan(l, accountId);
  };

  const changeClass = (i: number, v: string) => {
    if (!rows) return;
    const c = parseClassValue(v);
    const next = [...rows];
    const r = next[i];
    const used = new Set(next.flatMap((x, j) => (j !== i && x.action.kind === "confirm" ? [x.action.plannedId] : [])));
    const usedTx = new Set(next.flatMap((x, j) => (j !== i && x.action.kind === "link" ? [x.action.txId] : [])));
    next[i] = { ...r, classification: c, edited: true, ...decideAction(r.statement, c, accountId, data.transactions, used, usedTx) };
    setRows(next);
  };

  const toImport = (rows ?? []).filter((r) => r.include && r.action.kind !== "duplicate");
  const doImport = async () => {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      const payload: BankImportRow[] = toImport.map((r) => ({
        key: r.key,
        date: r.statement.date,
        amount: r.statement.amount,
        description: r.statement.description,
        type: r.classification.type,
        category: r.classification.category,
        incomeSource: r.classification.incomeSource,
        action: r.action as BankImportRow["action"],
        learn: r.edited ? { memoryKey: memoryKey(r.statement.description) } : undefined,
      }));
      const res = await importBankRows(accountId, payload, { cashAccountId: cash?.id ?? null, today });
      setResult(res);
      setRows(null);
      toast.success(`取り込みました（新規${res.added}件・予定を確定${res.confirmed}件・記録済みと一致${res.linked}件）`);
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : "取り込めませんでした");
      console.error(e);
    } finally {
      setBusy(false);
    }
  };

  const last = parsed ? lastBalance(parsed.statements) : null;
  const appBalance = last ? (assetSummary(data.accounts, data.transactions, last.date).byAccount[accountId] ?? 0) : null;
  const header = loaded ? loaded.rows[loaded.headerRow] ?? [] : [];
  const colOptions = header.map((h, i) => ({ value: String(i), label: `${i + 1}列目：${h || "（空）"}` }));
  const counts = rows
    ? {
        new: rows.filter((r) => r.include && r.action.kind === "new").length,
        confirm: rows.filter((r) => r.include && r.action.kind === "confirm").length,
        link: rows.filter((r) => r.include && r.action.kind === "link").length,
        dup: rows.filter((r) => r.action.kind === "duplicate").length,
      }
    : null;

  return (
    <div>
      <PageHeader title="銀行CSVの取り込み" description="ゆうちょ銀行などの入出金明細（CSV）を読み込み、収入・支出としてまとめて登録します。" />

      <div className="bg-info-soft mb-4 flex gap-3 rounded-xl p-4 text-sm">
        <Lock className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          CSV はこの端末のブラウザの中だけで読み込み、外部には送信しません。ゆうちょダイレクトの「入出金明細」からダウンロードした CSV
          をそのまま選んでください（ほかの銀行の CSV も、列を選べば取り込めます）。
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>1. ファイルを選ぶ</CardTitle>
          <CardDescription>同じ明細は二度取り込まれません。期間が重なる CSV を続けて取り込んでも大丈夫です。</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Field label="取り込む口座" htmlFor="imp-acc">
            <AccountSelect
              id="imp-acc"
              accounts={data.accounts}
              value={accountId}
              onChange={(v) => {
                setAccountId(v);
                if (loaded && rows) buildPlan(loaded, v);
              }}
            />
          </Field>
          <Field label="CSV ファイル" htmlFor="imp-file" hint={loaded ? `${loaded.fileName}（${loaded.encoding}）` : undefined}>
            <input
              ref={fileRef}
              id="imp-file"
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onFile(f);
                e.target.value = "";
              }}
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <FileUp aria-hidden />
              CSV を選ぶ
            </Button>
          </Field>
          {error && (
            <p className="text-destructive text-sm sm:col-span-2" role="alert">
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {loaded && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>2. 列の確認</CardTitle>
            <CardDescription>
              {loaded.detected ? "見出しから列を自動で判定しました。違っていたら選び直してください。" : "見出しを判定できませんでした。日付・金額・内容の列を選んでください。"}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            <Field label="見出しの行" htmlFor="imp-head" className="min-w-0">
              <Select value={String(loaded.headerRow)} onValueChange={(v) => setMap({ headerRow: Number(v) })}>
                <SelectTrigger id="imp-head" className={TRUNCATE}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {loaded.rows.slice(0, 15).map((r, i) => (
                    <SelectItem key={i} value={String(i)}>
                      {i + 1}行目：{r.slice(0, 3).join(" / ").slice(0, 30)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <ColumnSelect label="日付" value={loaded.map.date} options={colOptions} onChange={(v) => setMap({ date: v ?? 0 })} />
            <ColumnSelect label="入金額（受入）" value={loaded.map.deposit} options={colOptions} optional onChange={(v) => setMap({ deposit: v, amount: null })} />
            <ColumnSelect label="出金額（払出）" value={loaded.map.withdrawal} options={colOptions} optional onChange={(v) => setMap({ withdrawal: v, amount: null })} />
            <ColumnSelect
              label="金額（入金＋・出金−の1列）"
              value={loaded.map.amount}
              options={colOptions}
              optional
              onChange={(v) => setMap({ amount: v, ...(v !== null ? { deposit: null, withdrawal: null } : {}) })}
            />
            <ColumnSelect label="残高（任意）" value={loaded.map.balance} options={colOptions} optional onChange={(v) => setMap({ balance: v })} />
            <ColumnSelect
              label="内容（摘要・詳細）"
              value={loaded.map.description[0] ?? null}
              options={colOptions}
              optional
              onChange={(v) => setMap({ description: v === null ? [] : [v, ...loaded.map.description.slice(1).filter((x) => x !== v)] })}
            />
            {parsed && parsed.skipped.length > 0 && (
              <p className="text-muted-foreground text-xs sm:col-span-3">
                読み飛ばした行：{parsed.skipped.slice(0, 5).map((s) => `${s.line}行目（${s.reason}）`).join("、")}
                {parsed.skipped.length > 5 && ` ほか${parsed.skipped.length - 5}行`}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {rows && counts && (
        <>
          <SectionTitle
            aside={
              <Button size="sm" variant="ghost" onClick={() => loaded && buildPlan(loaded, accountId)}>
                <RotateCcw aria-hidden />
                判定をやり直す
              </Button>
            }
          >
            3. 内容の確認（{rows.length}件）
          </SectionTitle>
          <p className="text-muted-foreground mb-2 text-xs">
            新規 {counts.new}件・予定を確定 {counts.confirm}件・記録済みと一致 {counts.link}件{counts.dup ? `・取り込み済み ${counts.dup}件` : ""}。
            分類を直すと、同じ内容の明細は次回から同じ分類になります。{!cash && "現金の口座がないため、ATM での引き出しは支出として登録します。"}
          </p>
          <Card className="divide-y py-0">
            {rows.map((r, i) => {
              const dup = r.action.kind === "duplicate";
              const planned = r.action.kind === "confirm" ? data.transactions.find((t) => t.id === (r.action as { plannedId: string }).plannedId) : null;
              return (
                <div key={r.key} className={cn("flex gap-3 px-3 py-2.5", dup && "text-muted-foreground")} data-testid="import-row">
                  <input
                    type="checkbox"
                    className="accent-primary mt-1 size-4 shrink-0"
                    checked={r.include && !dup}
                    disabled={dup}
                    aria-label={`${formatDateJa(r.statement.date)} ${r.statement.description}を取り込む`}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)))}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="num shrink-0 text-xs">{`${Number(r.statement.date.slice(5, 7))}/${Number(r.statement.date.slice(8, 10))}`}</span>
                      <span className="min-w-0 flex-1 truncate">{r.statement.description || "—"}</span>
                      <span className={cn("num shrink-0 font-medium", r.statement.amount > 0 && !dup && "text-positive")}>
                        {r.statement.amount > 0 ? "+" : "−"}
                        {yen(Math.abs(r.statement.amount))}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Select value={classValue(r.classification)} onValueChange={(v) => changeClass(i, v)} disabled={dup}>
                        <SelectTrigger className="h-8 w-auto min-w-[9rem] text-xs" aria-label="分類">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {r.statement.amount > 0
                            ? INCOME_SOURCES.map((src) => (
                                <SelectItem key={src} value={`i:${src}`}>
                                  収入：{INCOME_SOURCE_LABELS[src]}
                                </SelectItem>
                              ))
                            : [
                                <SelectItem key="t" value="t">
                                  現金への移動（ATM）
                                </SelectItem>,
                                ...EXPENSE_CATEGORIES.map((c) => (
                                  <SelectItem key={c} value={`e:${c}`}>
                                    支出：{EXPENSE_CATEGORY_LABELS[c]}
                                  </SelectItem>
                                )),
                              ]}
                        </SelectContent>
                      </Select>
                      <Badge variant={r.action.kind === "new" ? "secondary" : r.action.kind === "duplicate" ? "outline" : "warning"} className="max-w-full truncate">
                        {actionText(r, planned?.memo)}
                      </Badge>
                    </div>
                  </div>
                </div>
              );
            })}
          </Card>
          <div className="mt-3 flex justify-end">
            <Button onClick={doImport} disabled={busy || toImport.length === 0}>
              <Upload aria-hidden />
              {toImport.length}件を取り込む
            </Button>
          </div>
        </>
      )}

      {result && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>取り込みました</CardTitle>
            <CardDescription>
              新規 {result.added}件・予定を確定 {result.confirmed}件・記録済みと一致 {result.linked}件{result.skipped ? `・取り込み済み ${result.skipped}件` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {last && appBalance !== null && (
              <div className="divide-y rounded-lg border px-3">
                <Row label={`CSV の残高（${formatDateJa(last.date, true)}）`} value={yen(last.balance)} />
                <Row label="アプリの残高（同じ日）" value={yen(appBalance)} />
                <Row label="差" value={appBalance === last.balance ? "一致しています" : signedYen(last.balance - appBalance)} tone={appBalance === last.balance ? "positive" : "warning"} strong />
              </div>
            )}
            {last && appBalance !== null && appBalance !== last.balance && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-muted-foreground text-xs">取り込んでいない入出金や、記録開始前の明細があると差が出ます。</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await adjustAccountBalance(accountId, last.balance, last.date);
                    toast.success("残高を CSV に合わせました（残高調整として記録）");
                  }}
                >
                  差額を残高調整として記録
                </Button>
              </div>
            )}
            <p>
              <Link href="/reconcile/" className="text-primary font-medium hover:underline">
                予定と実績の照合
              </Link>
              で、残っている確認待ちの予定を確認できます。
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function actionText(r: ImportRow, plannedMemo?: string): string {
  switch (r.action.kind) {
    case "new":
      return "新規登録";
    case "confirm":
      return `予定「${plannedMemo ?? ""}」を確定`;
    case "link":
      return "記録済みと一致";
    case "duplicate":
      return "取り込み済み";
  }
}

function ColumnSelect({
  label,
  value,
  options,
  optional = false,
  onChange,
}: {
  label: string;
  value: number | null;
  options: { value: string; label: string }[];
  optional?: boolean;
  onChange: (v: number | null) => void;
}) {
  const id = React.useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value === null ? "none" : String(value)} onValueChange={(v) => onChange(v === "none" ? null : Number(v))}>
        <SelectTrigger id={id} className={TRUNCATE}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {optional && <SelectItem value="none">使わない</SelectItem>}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label.slice(0, 28)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
