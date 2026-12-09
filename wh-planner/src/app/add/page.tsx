import type { Metadata } from "next";
import { Suspense } from "react";
import { AddView } from "@/components/views/add-view";

export const metadata: Metadata = { title: "収入・支出の登録" };

export default function Page() {
  return (
    <Suspense>
      <AddView />
    </Suspense>
  );
}
