"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useReadyData } from "@/components/app-data";
import { PageHeader } from "@/components/common/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { TransactionForm, ImpactPreview, type ImpactRow } from "@/components/forms/transaction-form";
import { TransactionList } from "@/components/views/transaction-list";
import { yen } from "@/lib/format";

export function AddView() {
  const ctx = useReadyData();
  const params = useSearchParams();
  const t = params.get("type");
  const defaultType = t === "income" || t === "transfer" ? t : "expense";
  const [last, setLast] = React.useState<ImpactRow[] | null>(null);
  if (!ctx) return null;
  const { snapshot } = ctx;
  const recent = ctx.data.transactions
    .filter((x) => x.deletedAt === null && x.status === "confirmed")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title="収入・支出の登録"
        description={
          <>
            今日あと使える額 <span className="num text-foreground font-semibold">{yen(snapshot.budget.todayRemaining)}</span>
            ・今月の残り生活予算 <span className="num text-foreground font-semibold">{yen(snapshot.budget.remainingLiving)}</span>
          </>
        }
      />
      <Card>
        <CardContent>
          <TransactionForm key={defaultType} defaultType={defaultType} autoFocusAmount onSaved={({ impact }) => setLast(impact)} />
        </CardContent>
      </Card>
      {last && last.length > 0 && (
        <div className="mt-4">
          <ImpactPreview rows={last} title="直前の登録による変化" />
        </div>
      )}
      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">最近の登録</h2>
          <Link href="/transactions/" className="text-primary text-xs hover:underline">
            すべて見る
          </Link>
        </div>
        <TransactionList items={recent} compact />
      </div>
    </div>
  );
}
