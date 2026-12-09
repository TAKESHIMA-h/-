import {
  BarChart3,
  Home,
  Landmark,
  ListOrdered,
  PiggyBank,
  Plane,
  PlusCircle,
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
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "ホーム", short: "ホーム", icon: Home },
  { href: "/add/", label: "収入・支出の登録", short: "登録", icon: PlusCircle },
  { href: "/transactions/", label: "取引履歴", short: "履歴", icon: ListOrdered },
  { href: "/budget/", label: "月間予算", short: "予算", icon: Wallet },
  { href: "/goals/", label: "貯金目標", short: "目標", icon: Target },
  { href: "/analysis/", label: "月間・年間分析", short: "分析", icon: BarChart3 },
  { href: "/income/", label: "年間収入・扶養", short: "年間収入", icon: Landmark },
  { href: "/assets/", label: "資産・口座", short: "資産", icon: PiggyBank },
  { href: "/simulation/", label: "ワーホリシミュレーション", short: "シミュレーション", icon: Plane },
  { href: "/settings/", label: "設定", short: "設定", icon: Settings },
];

export function isActive(pathname: string, href: string): boolean {
  const norm = (p: string) => (p.endsWith("/") ? p : `${p}/`);
  if (href === "/") return pathname === "/" || pathname === "";
  return norm(pathname).startsWith(href);
}
