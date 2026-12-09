import type { Metadata } from "next";
import { AssetsView } from "@/components/views/assets-view";

export const metadata: Metadata = { title: "資産・口座" };

export default function Page() {
  return <AssetsView />;
}
