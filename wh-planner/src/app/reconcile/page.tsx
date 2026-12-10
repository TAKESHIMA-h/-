import type { Metadata } from "next";
import { ReconcileView } from "@/components/views/reconcile-view";

export const metadata: Metadata = { title: "予定と実績の照合" };

export default function Page() {
  return <ReconcileView />;
}
