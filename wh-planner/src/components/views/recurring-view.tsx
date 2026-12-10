"use client";

import * as React from "react";
import Link from "next/link";
import { Info, Pencil, Plus } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatTile } from "@/components/common/stat";
import { RecurringDialog } from "@/components/forms/recurring-dialog";
import { TransactionList } from "@/components/views/transaction-list";
import { EXPENSE_CATEGORY_LABELS, INCOME_SOURCE_LABELS } from "@/lib/constants";
import { normalizeRecurring } from "@/lib/defaults";
import { addDays, formatDateJa } from "@/lib/calc/dates";
import { nextRecurringDate, recurrenceText, recurringMonthlyEquivalent } from "@/lib/calc/schedule";
import { signedYen, yen } from "@/lib/format";
import type { FixedCost } from "@/lib/types";

export function RecurringView() {
  const ctx = useReadyData();
  const [editing, setEditing] = React.useState<{ item: FixedCost | null; type: "income" | "expense" } | null>(null);
  if (!ctx) return null;
  const { data, today } = ctx;
  const items = data.fixedCosts.filter((f) => f.deletedAt === null).map((f) => ({ raw: f, n: normalizeRecurring(f) }));
  const incomes = items.filter((i) => i.n.type === "income");
  const expenses = items.filter((i) => i.n.type === "expense");
  const monthly = (list: typeof items) => list.filter((i) => i.n.active).reduce((s, i) => s + recurringMonthlyEquivalent(i.raw), 0);
  const inc = monthly(incomes);
  const exp = monthly(expenses);
  const horizon = addDays(today, 30);
  const upcoming = data.transactions
    .filter((t) => t.deletedAt === null && t.status === "planned" && t.fixedCostId && t.date >= today && t.date <= horizon)
    .sort((a, b) => a.date.localeCompare(b.date));

  const list = (rows: typeof items, type: "income" | "expense") => (
    <Card className="py-2">
      <CardContent className="divide-y px-3">
        {rows.length === 0 && <p className="text-muted-foreground py-4 text-center text-sm">{type === "income" ? "固定収入はありません" : "固定支出はありません"}</p>}
        {rows
          .sort((a, b) => (nextRecurringDate(a.raw, today) ?? "9999").localeCompare(nextRecurringDate(b.raw, today) ?? "9999"))
          .map(({ raw, n }) => {
            const next = nextRecurringDate(raw, today);
            return (
              <div key={raw.id} className="flex items-center gap-3 py-2.5" data-testid="recurring-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {n.name}
                    {!n.active && <Badge variant="secondary">停止中</Badge>}
                    {n.variable && <Badge variant="outline">変動・見込み</Badge>}
                    {n.autoConfirm && <Badge variant="secondary">自動確定</Badge>}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {type === "income" ? INCOME_SOURCE_LABELS[n.incomeSource ?? "other"] : EXPENSE_CATEGORY_LABELS[n.category]}・{recurrenceText(raw)}
                    {next && n.active ? `・次回 ${formatDateJa(next)}` : ""}
                    {n.endDate ? `・${formatDateJa(n.endDate, true)}まで` : n.endMonth ? `・${n.endMonth.replace("-", "年")}月まで` : ""}
                  </div>
                </div>
                <span className={type === "income" ? "num text-positive text-sm font-semibold" : "num text-sm font-semibold"}>
                  {type === "income" ? "+" : ""}
                  {yen(n.amount)}
                </span>
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing({ item: raw, type })} aria-label={`${n.name}を編集`}>
                  <Pencil aria-hidden />
                </Button>
              </div>
            );
          })}
      </CardContent>
    </Card>
  );

  return (
    <div>
      <PageHeader
        title="固定収支"
        description="毎月の仕送り・家賃・光熱費など、くり返す収入と支出。予定日に合わせて予定を自動で登録します。"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => setEditing({ item: null, type: "income" })}>
              <Plus aria-hidden />
              収入
            </Button>
            <Button size="sm" onClick={() => setEditing({ item: null, type: "expense" })}>
              <Plus aria-hidden />
              支出
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="固定収入（月あたり）" value={yen(inc)} tone="positive" />
        <StatTile label="固定支出（月あたり）" value={yen(exp)} />
        <StatTile label="差額" value={signedYen(inc - exp)} tone={inc - exp < 0 ? "warning" : "default"} className="col-span-2 sm:col-span-1" />
      </div>

      <div className="bg-info-soft mt-4 flex gap-3 rounded-xl p-4 text-sm">
        <Info className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p>
            「自動確定」の項目は予定日に予定額のまま実績になります。電気・水道・ガスなど金額が変わるものは、支払ったら
            <Link href="/reconcile/" className="text-primary font-medium hover:underline">
              予定と実績の照合
            </Link>
            で実際の金額に確定してください。
          </p>
          <p className="text-muted-foreground text-xs">
            ララコープの月収50,000円などのアルバイト収入は、勤務予定（カレンダー）や給与の記録と二重に数えないよう、ここではなく
            <Link href="/goals/" className="text-primary hover:underline">
              収入目標
            </Link>
            で管理します。
          </p>
        </div>
      </div>

      <SectionTitle>収入</SectionTitle>
      {list(incomes, "income")}

      <SectionTitle>支出</SectionTitle>
      {list(expenses, "expense")}

      <SectionTitle>これから30日の予定</SectionTitle>
      <TransactionList items={upcoming} emptyText="30日以内の予定はありません。" />

      <RecurringDialog
        key={editing === null ? "closed" : (editing.item?.id ?? `new-${editing.type}`)}
        open={editing !== null}
        item={editing?.item ?? null}
        defaultType={editing?.type}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}
