import { cn } from "@/lib/utils";
import { yen } from "@/lib/format";

export interface MeterItem {
  key: string;
  label: string;
  value: number;
  /** 予算（なければ最大値に対する比較） */
  limit?: number;
  sub?: string;
  /** 固定費など、予算どおりに使い切るのが普通の項目（80%以上でも注意色にしない） */
  fixed?: boolean;
}

/**
 * 名前・バー・金額の一覧。予算があるときは予算に対する割合、なければ最大値に対する長さで表す。
 * 予算の80%以上はオレンジ、超過は赤系（アイコンの代わりに数値と文言を併記）。
 */
export function MeterList({ items, emptyText = "記録がありません" }: { items: MeterItem[]; emptyText?: string }) {
  if (!items.length) return <p className="text-muted-foreground text-sm">{emptyText}</p>;
  const max = Math.max(...items.map((i) => Math.max(i.value, i.limit ?? 0)), 1);
  return (
    <ul className="space-y-3">
      {items.map((i) => {
        const hasLimit = i.limit !== undefined && i.limit > 0;
        const ratio = hasLimit ? i.value / i.limit! : i.value / max;
        const over = hasLimit && i.value > i.limit!;
        const near = hasLimit && !over && !i.fixed && ratio >= 0.8;
        return (
          <li key={i.key}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="truncate">{i.label}</span>
              <span className="num shrink-0">
                {yen(i.value)}
                {hasLimit && <span className="text-muted-foreground text-xs"> / {yen(i.limit!)}</span>}
              </span>
            </div>
            <div className={cn("mt-1 h-2 w-full overflow-hidden rounded-full", over ? "bg-destructive/15" : near ? "bg-warning/15" : "bg-primary/12")}>
              <div
                className={cn("h-full rounded-full", over ? "bg-destructive" : near ? "bg-warning" : "bg-primary")}
                style={{ width: `${Math.min(100, Math.max(ratio > 0 ? 2 : 0, ratio * 100))}%` }}
              />
            </div>
            {(i.sub || over) && (
              <div className={cn("mt-0.5 text-[11px]", over ? "text-destructive" : "text-muted-foreground")}>
                {over ? `予算を${yen(i.value - i.limit!)}超過` : i.sub}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
