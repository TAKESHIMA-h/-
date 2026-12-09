import type { Metadata } from "next";
import { SetupWizard } from "@/components/views/setup-wizard";

export const metadata: Metadata = { title: "初期設定" };

export default function Page() {
  return <SetupWizard />;
}
