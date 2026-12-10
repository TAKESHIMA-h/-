import type { Metadata } from "next";
import { ImportView } from "@/components/views/import-view";

export const metadata: Metadata = { title: "銀行CSVの取り込み" };

export default function Page() {
  return <ImportView />;
}
