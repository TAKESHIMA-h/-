"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, Plane } from "lucide-react";
import { cn } from "@/lib/utils";
import { NAV_GROUP_LABELS, NAV_ITEMS, isActive, type NavGroup } from "@/lib/nav";
import { useAppData } from "@/components/app-data";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { GoogleAutoSync } from "@/components/google-sync";

const BOTTOM = ["/", "/transactions/", "/add/", "/budget/"];

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="bg-primary text-primary-foreground flex size-8 items-center justify-center rounded-lg">
        <Plane className="size-4" aria-hidden />
      </span>
      <span className="leading-tight">
        ワーホリ資金
        <span className="text-muted-foreground block text-[11px] font-normal">Working Holiday Planner</span>
      </span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { loaded, ready } = useAppData();
  // メニューを開いたページを覚えておき、ページが変わったら自動で閉じる
  const [menuOpenAt, setMenuOpenAt] = React.useState<string | null>(null);
  const menuOpen = menuOpenAt === pathname;
  const setMenuOpen = (open: boolean) => setMenuOpenAt(open ? pathname : null);
  const isSetup = pathname.startsWith("/setup");

  // 初期設定が終わっていなければ初期設定画面へ
  React.useEffect(() => {
    if (loaded && !ready && !isSetup) router.replace("/setup/");
  }, [loaded, ready, isSetup, router]);


  if (isSetup) {
    return <main className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">{children}</main>;
  }

  return (
    <div className="flex min-h-dvh">
      <GoogleAutoSync />
      {/* PC: サイドバー */}
      <aside className="bg-card sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r lg:flex">
        <div className="px-5 py-5">
          <Brand />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 pb-6" aria-label="メインメニュー">
          {(Object.keys(NAV_GROUP_LABELS) as NavGroup[]).map((group) => (
            <div key={group} className="mb-3">
              <p className="text-muted-foreground px-3 pt-1 pb-1 text-[11px] font-medium">{NAV_GROUP_LABELS[group]}</p>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm transition-colors",
                        active ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <item.icon className="size-4" aria-hidden />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
        <p className="text-muted-foreground px-5 pb-5 text-[11px] leading-relaxed">
          データはこの端末のブラウザ内にだけ保存されます。Google カレンダー連携は予定を読むだけで、家計のデータは送りません。
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* モバイル: ヘッダー */}
        <header className="bg-card/90 sticky top-0 z-30 flex h-14 items-center justify-between border-b px-4 backdrop-blur lg:hidden">
          <Brand />
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-4 pb-28 sm:px-6 lg:px-8 lg:pt-8 lg:pb-12">
          {loaded && ready ? children : <PageSkeleton />}
        </main>
      </div>

      {/* モバイル: 下部ナビ */}
      <nav
        className="bg-card/95 safe-bottom fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur lg:hidden"
        aria-label="メインメニュー"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {BOTTOM.map((href) => {
            const item = NAV_ITEMS.find((n) => n.href === href)!;
            const active = isActive(pathname, href);
            if (href === "/add/") {
              return (
                <Link key={href} href={href} className="flex flex-col items-center justify-center py-1.5" aria-label="収入・支出を登録">
                  <span className="bg-primary text-primary-foreground -mt-5 flex size-13 items-center justify-center rounded-full shadow-md ring-4 ring-[var(--background)]">
                    <item.icon className="size-6" aria-hidden />
                  </span>
                  <span className={cn("mt-0.5 text-[11px]", active ? "text-foreground font-medium" : "text-muted-foreground")}>登録</span>
                </Link>
              );
            }
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn("-mt-px flex flex-col items-center justify-center gap-0.5 border-t-[3px] py-2 text-[11px]", active ? "border-primary text-foreground font-semibold" : "border-transparent text-muted-foreground")}
              >
                <item.icon className="size-5" aria-hidden />
                {item.short}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="text-muted-foreground -mt-px flex flex-col items-center justify-center gap-0.5 border-t-[3px] border-transparent py-2 text-[11px]"
          >
            <Menu className="size-5" aria-hidden />
            メニュー
          </button>
        </div>
      </nav>

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="bottom">
          <SheetHeader>
            <SheetTitle>メニュー</SheetTitle>
            <SheetDescription className="sr-only">ページを選んで移動します</SheetDescription>
          </SheetHeader>
          <div className="max-h-[70dvh] space-y-3 overflow-y-auto px-4 pb-6">
            {(Object.keys(NAV_GROUP_LABELS) as NavGroup[]).map((group) => (
              <div key={group}>
                <p className="text-muted-foreground mb-1.5 text-xs font-medium">{NAV_GROUP_LABELS[group]}</p>
                <div className="grid grid-cols-4 gap-2">
                  {NAV_ITEMS.filter((i) => i.group === group).map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "flex flex-col items-center gap-1.5 rounded-xl border px-1 py-2.5 text-center text-[11px] leading-tight",
                        isActive(pathname, item.href) ? "border-primary bg-accent font-medium" : "hover:bg-accent",
                      )}
                    >
                      <item.icon className="text-ink size-5" aria-hidden />
                      {item.short}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="読み込み中">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-36 w-full" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}
