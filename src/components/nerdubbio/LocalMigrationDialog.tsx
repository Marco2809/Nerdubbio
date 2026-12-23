import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/lib/toast";
import {
  clearLocalLegacy,
  loadLocalLegacy,
  localLegacyHasData,
  localLegacyMediaCount,
} from "@/lib/local-legacy";
import { useUserStore } from "@/lib/user-store";
import { useI18n } from "@/lib/i18n";

/** Dialog una tantum: importa dati localStorage nel cloud. */
export function LocalMigrationDialog() {
  const { t } = useI18n();
  const { state, loading, importLocal, skipLocalMigration } = useUserStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [legacy] = useState(() => loadLocalLegacy());

  useEffect(() => {
    if (loading || state.localMigrated) return;
    if (!localLegacyHasData(legacy)) return;
    if (Object.keys(state.media).length > 0) return;
    setOpen(true);
  }, [loading, state.localMigrated, state.media, legacy]);

  if (!open || !legacy) return null;

  const count = localLegacyMediaCount(legacy);

  async function handleImport() {
    setBusy(true);
    try {
      await importLocal(legacy!);
      clearLocalLegacy();
      toast.success(t("localMigration.successTitle"), {
        description: t("localMigration.successDesc", { count }),
      });
      setOpen(false);
    } catch (e) {
      toast.error(t("localMigration.importFailed"), {
        description: e instanceof Error ? e.message : t("common.retry"),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSkip() {
    setBusy(true);
    try {
      await skipLocalMigration();
      clearLocalLegacy();
      setOpen(false);
    } catch (e) {
      toast.error(t("common.error"), {
        description: e instanceof Error ? e.message : t("common.retry"),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("localMigration.title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("localMigration.body", { count })}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="mt-2 grid gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleImport()}
            className="btn-main"
          >
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {t("localMigration.importBtn")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSkip()}
            className="btn-line"
          >
            {t("localMigration.skipBtn")}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
