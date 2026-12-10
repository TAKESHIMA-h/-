import type { Metadata } from "next";
import { SubscriptionsView } from "@/components/views/subscriptions-view";

export const metadata: Metadata = { title: "サブスクリプション" };

export default function Page() {
  return <SubscriptionsView />;
}
