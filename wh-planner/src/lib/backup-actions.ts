"use client";
import { downloadText, exportBackup, markBackedUp } from "@/lib/db/backup";

/** 全データを JSON でダウンロードし、バックアップ日時を記録する */
export async function downloadBackupNow(today: string) {
  const file = await exportBackup();
  downloadText(`wh-planner-backup-${today}.json`, JSON.stringify(file, null, 2), "application/json");
  await markBackedUp();
}
