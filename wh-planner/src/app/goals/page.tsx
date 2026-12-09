import type { Metadata } from "next";
import { GoalsView } from "@/components/views/goals-view";

export const metadata: Metadata = { title: "貯金目標" };

export default function Page() {
  return <GoalsView />;
}
