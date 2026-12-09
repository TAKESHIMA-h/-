import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronRight, Info } from "lucide-react";
import type { Advice } from "@/lib/calc/advice";
import { cn } from "@/lib/utils";

const STYLE = {
  warning: { icon: AlertTriangle, box: "bg-warning-soft", icon_c: "text-warning", label: "注意" },
  info: { icon: Info, box: "bg-info-soft", icon_c: "text-primary", label: "情報" },
  positive: { icon: CheckCircle2, box: "bg-positive-soft", icon_c: "text-positive", label: "良好" },
} as const;

/** 色だけで意味を伝えないよう、アイコンと読み上げ用ラベルを必ず付ける */
export function AdviceList({ items, limit }: { items: Advice[]; limit?: number }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (!shown.length) {
    return <p className="text-muted-foreground text-sm">今のところ特に気になる点はありません。</p>;
  }
  return (
    <ul className="space-y-2" data-testid="advice-list">
      {shown.map((a) => {
        const s = STYLE[a.level];
        const body = (
          <div className={cn("flex gap-3 rounded-lg p-3", s.box)}>
            <s.icon className={cn("mt-0.5 size-4 shrink-0", s.icon_c)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm leading-relaxed">
                <span className="sr-only">{s.label}: </span>
                {a.text}
              </p>
              {a.detail && <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{a.detail}</p>}
            </div>
            {a.href && <ChevronRight className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />}
          </div>
        );
        return <li key={a.id}>{a.href ? <Link href={a.href} className="block hover:opacity-90">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}
