import type { Metadata } from "next";
import { AnalysisView } from "@/components/views/analysis-view";

export const metadata: Metadata = { title: "分析" };

export default function Page() {
  return <AnalysisView />;
}
