import type { Metadata } from "next";
import { SettingsView } from "@/components/views/settings-view";

export const metadata: Metadata = { title: "設定" };

export default function Page() {
  return <SettingsView />;
}
