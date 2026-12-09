import type { Metadata } from "next";
import { TransactionsView } from "@/components/views/transactions-view";

export const metadata: Metadata = { title: "取引履歴" };

export default function Page() {
  return <TransactionsView />;
}
