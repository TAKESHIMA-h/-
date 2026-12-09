"use client";

import { toast } from "sonner";
import { HardDriveDownload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useReadyData } from "@/components/app-data";
import { diffDays } from "@/lib/calc/dates";
import { downloadBackupNow } from "@/lib/backup-actions";

/** ブラウザのデータ削除で記録が消えるのを防ぐため、定期的にバックアップを促す */
export function BackupBanner() {
  const ctx = useReadyData();
  if (!ctx) return null;
  const { settings, transactions } = ctx.data;
  const hasData = transactions.some((t) => t.deletedAt === null && t.status === "confirmed");
  if (!hasData) return null;
  const last = settings.lastBackupAt ? settings.lastBackupAt.slice(0, 10) : null;
  const since = last ? diffDays(last, ctx.today) : settings.setupDate ? diffDays(settings.setupDate, ctx.today) : 0;
  const due = last ? since >= settings.backupReminderDays : since >= 3;
  if (!due) return null;
  return (
    <div className="bg-warning-soft mb-4 flex flex-wrap items-center gap-3 rounded-xl p-3 text-sm" role="status">
      <HardDriveDownload className="text-warning size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {last ? `最後のバックアップから${since}日たっています。` : "まだバックアップがありません。"}
        <span className="text-muted-foreground block text-xs">ブラウザのデータを削除すると記録が消えることがあります。JSON ファイルを保存しておきましょう。</span>
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={async () => {
          await downloadBackupNow(ctx.today);
          toast.success("バックアップを保存しました");
        }}
      >
        今すぐバックアップ
      </Button>
    </div>
  );
}
