"use client";

import * as React from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { ChevronRight, Download, FileSpreadsheet, Laptop, Moon, ShieldCheck, Sun, Trash2, Upload } from "lucide-react";
import { useReadyData } from "@/components/app-data";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Row } from "@/components/common/stat";
import { Field } from "@/components/common/field";
import { downloadBackupNow } from "@/lib/backup-actions";
import { BackupFormatError, downloadText, parseBackup, restoreBackup, transactionsToCsv, wipeAll, type BackupFile } from "@/lib/db/backup";
import { updateSettings } from "@/lib/db/repo";
import { INCOME_SOURCE_LABELS } from "@/lib/constants";
import { INCOME_SOURCES, type ThemePreference } from "@/lib/types";
import { cn } from "@/lib/utils";

const THEMES: { value: ThemePreference; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: "system", label: "端末に合わせる", icon: Laptop },
  { value: "light", label: "ライト", icon: Sun },
  { value: "dark", label: "ダーク", icon: Moon },
];

function formatTs(ts: string | null) {
  if (!ts) return "まだありません";
  const d = new Date(ts);
  return d.toLocaleString("ja-JP", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function SettingsView() {
  const ctx = useReadyData();
  const { theme, setTheme } = useTheme();
  const [pending, setPending] = React.useState<BackupFile | null>(null);
  const [wipeOpen, setWipeOpen] = React.useState(false);
  const [wipeText, setWipeText] = React.useState("");
  const [persisted, setPersisted] = React.useState<boolean | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  if (!ctx) return null;
  const { data, today } = ctx;
  const { settings } = data;
  const accounts = data.accounts.filter((a) => a.deletedAt === null && !a.archived);
  const counts = {
    tx: data.transactions.filter((t) => t.deletedAt === null).length,
    accounts: accounts.length,
  };

  const changeTheme = async (v: ThemePreference) => {
    setTheme(v);
    await updateSettings({ theme: v });
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setPending(parseBackup(await file.text()));
    } catch (err) {
      toast.error(err instanceof BackupFormatError ? err.message : "ファイルを読み込めませんでした");
    }
  };

  const doRestore = async () => {
    if (!pending) return;
    await restoreBackup(pending);
    const t = pending.data.settings[0]?.theme;
    if (t) setTheme(t);
    setPending(null);
    toast.success("バックアップから復元しました");
  };

  const doWipe = async () => {
    await wipeAll();
    setWipeOpen(false);
    setWipeText("");
    toast("すべてのデータを削除しました");
  };

  return (
    <div>
      <PageHeader title="設定・バックアップ" />

      <Card>
        <CardHeader>
          <CardTitle>表示</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="テーマ">
            {THEMES.map((t) => {
              const active = (theme ?? settings.theme) === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => changeTheme(t.value)}
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-lg border p-3 text-xs font-medium transition-colors",
                    active ? "border-primary bg-primary/5 text-foreground" : "text-muted-foreground hover:bg-muted",
                  )}
                >
                  <t.icon className="size-5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <SectionTitle>バックアップ・書き出し</SectionTitle>
      <Card>
        <CardContent className="space-y-5">
          <div className="divide-y text-sm">
            <Row label="最後のバックアップ" value={formatTs(settings.lastBackupAt)} tone={settings.lastBackupAt ? "default" : "warning"} />
            <Row label="記録している取引" value={`${counts.tx}件`} />
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <Button
              onClick={async () => {
                await downloadBackupNow(today);
                toast.success("バックアップを保存しました");
              }}
            >
              <Download /> JSON でバックアップ
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                downloadText(`wh-planner-transactions-${today}.csv`, transactionsToCsv(data), "text/csv");
                toast.success("CSV を書き出しました");
              }}
            >
              <FileSpreadsheet /> 取引を CSV で書き出す
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload /> バックアップから復元
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={onFile} data-testid="restore-input" />
          </div>
          <Field label="バックアップのお知らせ" htmlFor="backup-days" hint="最後のバックアップからこの日数がたつと、ホームでお知らせします。" className="max-w-xs">
            <Select value={String(settings.backupReminderDays)} onValueChange={(v) => updateSettings({ backupReminderDays: Number(v) })}>
              <SelectTrigger id="backup-days" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[7, 14, 30, 60].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d}日ごと
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </CardContent>
      </Card>

      <SectionTitle>入力を速くする既定の口座</SectionTitle>
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="支出の既定の支払い元" htmlFor="def-expense">
            <Select value={settings.defaultExpenseAccountId ?? ""} onValueChange={(v) => updateSettings({ defaultExpenseAccountId: v })}>
              <SelectTrigger id="def-expense" className="w-full">
                <SelectValue placeholder="選択してください" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {INCOME_SOURCES.map((src) => (
            <Field key={src} label={`${INCOME_SOURCE_LABELS[src]}の受取先`} htmlFor={`def-${src}`}>
              <Select
                value={settings.defaultIncomeAccount[src] ?? ""}
                onValueChange={(v) => updateSettings({ defaultIncomeAccount: { ...settings.defaultIncomeAccount, [src]: v } })}
              >
                <SelectTrigger id={`def-${src}`} className="w-full">
                  <SelectValue placeholder="選択してください" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ))}
        </CardContent>
      </Card>

      <SectionTitle>目標・予算などの変更</SectionTitle>
      <Card className="py-1">
        <CardContent className="divide-y px-0">
          {[
            { href: "/goals/", label: "貯金目標・渡航日・就活資金" },
            { href: "/budget/", label: "仕送り・生活予算・固定費・カテゴリー予算" },
            { href: "/assets/", label: "口座・目的別資金" },
            { href: "/income/", label: "年間収入の基準額" },
            { href: "/simulation/", label: "ワーホリ資金シミュレーションの条件" },
          ].map((l) => (
            <Link key={l.href} href={l.href} className="hover:bg-muted/60 flex items-center justify-between px-4 py-3 text-sm">
              {l.label}
              <ChevronRight className="text-muted-foreground size-4" aria-hidden />
            </Link>
          ))}
        </CardContent>
      </Card>

      <SectionTitle>データとプライバシー</SectionTitle>
      <Card>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          <p className="flex gap-2">
            <ShieldCheck className="text-positive mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              記録したデータは、この端末のブラウザ内（IndexedDB）にだけ保存されます。外部のサーバーや AI サービスには送信しません。月間レポートやアドバイスも、端末内の計算だけで作っています。
            </span>
          </p>
          <p className="text-muted-foreground">
            ブラウザの「閲覧データを削除」や端末の故障でデータが消えることがあります。定期的に JSON バックアップを保存し、別の端末に移すときは「バックアップから復元」を使ってください。
          </p>
          <div className="divide-y">
            <Row
              label="ブラウザによる保存の保護"
              value={persisted === null ? "確認できません" : persisted ? "有効" : "未許可"}
              tone={persisted ? "positive" : "muted"}
              hint="有効だと、容量不足のときにブラウザがデータを自動削除しにくくなります"
            />
            <Row label="クラウド同期" value="未使用" tone="muted" hint="将来、Supabase などで同期できるようデータ構造を用意しています" />
          </div>
        </CardContent>
      </Card>

      <SectionTitle>データの削除</SectionTitle>
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle>すべてのデータを削除</CardTitle>
          <CardDescription>取引・口座・設定をすべて削除し、初期設定からやり直します。元に戻せないので、先にバックアップを保存してください。</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setWipeOpen(true)}>
            <Trash2 /> すべて削除
          </Button>
        </CardContent>
      </Card>

      <p className="text-muted-foreground mt-6 text-center text-xs">ワーホリ資金プランナー・データ形式 v1</p>

      <AlertDialog open={pending !== null} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>バックアップから復元しますか？</AlertDialogTitle>
            <AlertDialogDescription>
              {pending && (
                <>
                  {formatTs(pending.exportedAt)} に作成したバックアップ（取引 {pending.data.transactions.filter((t) => t.deletedAt === null).length}件・口座{" "}
                  {pending.data.accounts.filter((a) => a.deletedAt === null).length}件）で、今のデータをすべて置き換えます。
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction onClick={doRestore}>置き換えて復元</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={wipeOpen} onOpenChange={(o) => { setWipeOpen(o); if (!o) setWipeText(""); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>すべてのデータを削除しますか？</AlertDialogTitle>
            <AlertDialogDescription>元に戻せません。確認のため「削除」と入力してください。</AlertDialogDescription>
          </AlertDialogHeader>
          <Input value={wipeText} onChange={(e) => setWipeText(e.target.value)} aria-label="確認の入力" placeholder="削除" />
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={wipeText !== "削除"} onClick={doWipe}>
              削除する
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
