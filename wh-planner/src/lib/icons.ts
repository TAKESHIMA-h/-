import {
  Bike,
  Briefcase,
  BriefcaseBusiness,
  Coins,
  Droplets,
  Fish,
  Flame,
  Fuel,
  Gamepad2,
  HandCoins,
  Home,
  MoreHorizontal,
  Package,
  Plane,
  ShoppingBasket,
  Smartphone,
  TrainFront,
  Users,
  UtensilsCrossed,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ExpenseCategory, IncomeSource } from "./types";

export const CATEGORY_ICONS: Record<ExpenseCategory, LucideIcon> = {
  rent: Home,
  electricity: Zap,
  water: Droplets,
  gas: Flame,
  food: ShoppingBasket,
  dining: UtensilsCrossed,
  social: Users,
  transport: TrainFront,
  fuel: Fuel,
  daily: Package,
  telecom: Smartphone,
  hobby: Gamepad2,
  job_hunting: Briefcase,
  wh_prep: Plane,
  other: MoreHorizontal,
};

export const SOURCE_ICONS: Record<IncomeSource, LucideIcon> = {
  fishing_port: Fish,
  uber_eats: Bike,
  other_job: BriefcaseBusiness,
  allowance: HandCoins,
  other: Coins,
};

/** 入力画面で並べる順（よく使うものを先に） */
export const QUICK_CATEGORY_ORDER: ExpenseCategory[] = [
  "food",
  "dining",
  "social",
  "daily",
  "transport",
  "fuel",
  "hobby",
  "telecom",
  "job_hunting",
  "wh_prep",
  "rent",
  "electricity",
  "water",
  "gas",
  "other",
];
