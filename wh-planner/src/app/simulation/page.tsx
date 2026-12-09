import type { Metadata } from "next";
import { SimulationView } from "@/components/views/simulation-view";

export const metadata: Metadata = { title: "資金シミュレーション" };

export default function Page() {
  return <SimulationView />;
}
