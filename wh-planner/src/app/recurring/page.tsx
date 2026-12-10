import type { Metadata } from "next";
import { RecurringView } from "@/components/views/recurring-view";

export const metadata: Metadata = { title: "固定収支" };

export default function Page() {
  return <RecurringView />;
}
