import {
  BarChart3,
  CalendarDays,
  FileUp,
  Home,
  Landmark,
  ListChecks,
  ListOrdered,
  PiggyBank,
  Plane,
  PlusCircle,
  Repeat,
  Repeat2,
  Settings,
  Target,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  short: string;
  icon: LucideIcon;
  group: NavGroup;
}

export type NavGroup = "daily" | "auto" | "plan";

export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  daily: "毎日の記録",
  auto: "予定・自動登録",
  plan: "計画・分析",
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "ホーム", short: "ホーム", icon: Home, group: "daily" },
  { href: "/add/", label: "収入・支出の登録", short: "登録", icon: PlusCircle, group: "daily" },
  { href: "/transactions/", label: "取引履歴", short: "履歴", icon: ListOrdered, group: "daily" },
  { href: "/reconcile/", label: "予定と実績の照合", short: "照合", icon: ListChecks, group: "daily" },
  { href: "/recurring/", label: "固定収支", short: "固定収支", icon: Repeat, group: "auto" },
  { href: "/subscriptions/", label: "サブスクリプション", short: "サブスク", icon: Repeat2, group: "auto" },
  { href: "/calendar/", label: "Googleカレンダー連携", short: "カレンダー", icon: CalendarDays, group: "auto" },
  { href: "/import/", label: "銀行CSVの取り込み", short: "CSV取込", icon: FileUp, group: "auto" },
  { href: "/budget/", label: "月間予算", short: "予算", icon: Wallet, group: "plan" },
  { href: "/goals/", label: "貯金目標・見込み", short: "目標", icon: Target, group: "plan" },
  { href: "/analysis/", label: "月間・年間分析", short: "分析", icon: BarChart3, group: "plan" },
  { href: "/income/", label: "年間収入・扶養", short: "年間収入", icon: Landmark, group: "plan" },
  { href: "/assets/", label: "資産・口座", short: "資産", icon: PiggyBank, group: "plan" },
  { href: "/simulation/", label: "ワーホリシミュレーション", short: "シミュレーション", icon: Plane, group: "plan" },
  { href: "/settings/", label: "設定", short: "設定", icon: Settings, group: "plan" },
];

export function isActive(pathname: string, href: string): boolean {
  const norm = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  if (href === "/") return pathname === "/" || pathname === "";
  return norm(pathname).startsWith(href);
}
