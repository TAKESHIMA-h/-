import type { Metadata } from "next";
import { IncomeView } from "@/components/views/income-view";

export const metadata: Metadata = { title: "年間収入・扶養" };

export default function Page() {
  return <IncomeView />;
}
