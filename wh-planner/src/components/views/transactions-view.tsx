"use client";

import * as React from "react";
import Link from "next/link";
import { Download, Plus, Search } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TransactionList, txTitle } from "@/components/views/transaction-list";
import { yen } from "@/lib/format";
import { formatMonthJa, monthOf } from "@/lib/calc/dates";
import { EXPENSE_CATEGORIES, INCOME_SOURCES } from "@/lib/types";
import { EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { downloadText, transactionsToCsv } from "@/lib/db/backup";

const PAGE = 100;

export function TransactionsView() {
  const ctx = useReadyData();
  const [month, setMonth] = React.useState<string>("current");
  const [type, setType] = React.useState<string>("all");
  const [cat, setCat] = React.useState<string>("all");
  const [status, setStatus] = React.useState<string>("all");
  const [q, setQ] = React.useState("");
  const [limit, setLimit] = React.useState(PAGE);

  const all = React.useMemo(
    () =>
      (ctx?.data.transactions ?? [])
        .filter((t) => t.deletedAt === null)
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    [ctx?.data.transactions],
  );

  if (!ctx) return null;
  const { today, data } = ctx;
  const cur = monthOf(today);
  const allMonths = Array.from(new Set([cur, ...all.map((t) => monthOf(t.date))]));
  const pastMonths = allMonths.filter((m) => m < cur).sort().reverse();
  // 先の月は予定だけ（近い順）
  const futureMonths = allMonths.filter((m) => m > cur).sort();
  const selMonth = month === "current" ? cur : month;
  const query = q.trim().toLowerCase();

  const filtered = all.filter((t) => {
    if (selMonth !== "all" && monthOf(t.date) !== selMonth) return false;
    // 「すべての期間」には来月以降の予定を含めない（月を選ぶと表示）
    if (selMonth === "all" && monthOf(t.date) > cur) return false;
    if (type !== "all" && t.type !== type) return false;
    if (status !== "all" && t.status !== status) return false;
    if (cat !== "all") {
      if (cat.startsWith("c:") && t.category !== cat.slice(2)) return false;
      if (cat.startsWith("s:") && t.incomeSource !== cat.slice(2)) return false;
    }
    if (query) {
      const hay = [t.memo, txTitle(t, data.accounts), String(t.amount), t.date].join(" ").toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  const confirmed = filtered.filter((t) => t.status === "confirmed");
  const incomeSum = confirmed.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
  const expenseSum = confirmed.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);

  return (
    <div>
      <PageHeader
        title="取引履歴"
        description="行をタップすると編集・削除できます。予定の収入・支出は実際の金額で確定できます。"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => downloadText(`wh-planner-transactions-${today}.csv`, transactionsToCsv(data), "text/csv;charset=utf-8")}>
              <Download aria-hidden />
              CSV
            </Button>
            <Button size="sm" asChild>
              <Link href="/add/">
                <Plus aria-hidden />
                登録
              </Link>
            </Button>
          </>
        }
      />

      <div className="bg-card mb-4 grid gap-2 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="メモ・金額で検索" className="pl-9" aria-label="検索" />
        </div>
        <Select value={month} onValueChange={(v) => { setMonth(v); setLimit(PAGE); }}>
          <SelectTrigger aria-label="月">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="current">今月（{formatMonthJa(monthOf(today))}）</SelectItem>
            <SelectItem value="all">今月までのすべて</SelectItem>
            {futureMonths.slice(0, 18).map((m) => (
              <SelectItem key={m} value={m}>
                {formatMonthJa(m)}（予定）
              </SelectItem>
            ))}
            {pastMonths.map((m) => (
              <SelectItem key={m} value={m}>
                {formatMonthJa(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={type} onValueChange={(v) => { setType(v); setCat("all"); }}>
          <SelectTrigger aria-label="種類">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">すべての種類</SelectItem>
            <SelectItem value="expense">支出</SelectItem>
            <SelectItem value="income">収入</SelectItem>
            <SelectItem value="transfer">口座間移動</SelectItem>
            <SelectItem value="adjustment">残高調整</SelectItem>
          </SelectContent>
        </Select>
        <Select value={cat} onValueChange={setCat}>
          <SelectTrigger aria-label="カテゴリー・収入源">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">すべてのカテゴリー</SelectItem>
            {type !== "income" && EXPENSE_CATEGORIES.map((c) => (
              <SelectItem key={c} value={`c:${c}`}>
                {EXPENSE_CATEGORY_LABELS[c]}
              </SelectItem>
            ))}
            {type !== "expense" && INCOME_SOURCES.map((s) => (
              <SelectItem key={s} value={`s:${s}`}>
                {INCOME_SOURCE_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger aria-label="状態">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">確定・予定</SelectItem>
            <SelectItem value="confirmed">確定のみ</SelectItem>
            <SelectItem value="planned">予定（未確定）のみ</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="text-muted-foreground mb-3 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs">
        <span>{filtered.length}件</span>
        <span>
          収入 <span className="num text-positive font-medium">{yen(incomeSum)}</span>
        </span>
        <span>
          支出 <span className="num text-foreground font-medium">{yen(expenseSum)}</span>
        </span>
        <span>
          差額 <span className="num text-foreground font-medium">{yen(incomeSum - expenseSum)}</span>
        </span>
      </div>

      <TransactionList items={filtered.slice(0, limit)} groupByDate emptyText="条件に合う記録はありません。" />
      {filtered.length > limit && (
        <div className="mt-4 text-center">
          <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
            さらに表示（残り{filtered.length - limit}件）
          </Button>
        </div>
      )}
    </div>
  );
}
