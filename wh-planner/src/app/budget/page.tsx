import type { Metadata } from "next";
import { BudgetView } from "@/components/views/budget-view";

export const metadata: Metadata = { title: "月間予算" };

export default function Page() {
  return <BudgetView />;
}
