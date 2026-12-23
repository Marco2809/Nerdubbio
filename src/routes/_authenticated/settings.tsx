import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { useUserStore } from "@/lib/user-store";
import { libraryApi, LIBRARY_QUERY_KEY } from "@/lib/php/library-client";
import { buildStatusPatches } from "@/lib/resolve-show-statuses";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { normalizeLocale, useI18n, pageTitle } from "@/lib/i18n";
import { LocaleSelect } from "@/components/nerdubbio/LocaleSelect";
import { TvTimeReimportCard } from "@/components/nerdubbio/TvTimeReimportCard";
import {
  pushSupported,
  getPushSubscription,
  enablePush,
  disablePush,
  sendTestPush,
} from "@/lib/push-client";
import { Download, Loader2, Trash2 } from "lucide-react";
import { auth as phpAuth } from "@/lib/php/client";
import { PLATFORMS } from "@/lib/platforms";
import { useAuth } from "@/lib/auth";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: pageTitle("settings") }] }),
  component: Settings,
});

function Settings() {
  const queryClient = useQueryClient();
  const { state, update } = useUserStore();
  const { t } = useI18n();
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const exportData = async () => {
    setExporting(true);
    try {
      const data = await phpAuth.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `nerdubbio-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(t("settings.exportDone"));
    } catch {
      toast.error(t("settings.exportError"));
    } finally {
      setExporting(false);
    }
  };
  const filters = state.upcomingFilters ?? {
    newSeries: true,
    seasonPremieres: true,
    includeMovies: true,
  };
  const setFilter = (patch: Partial<typeof filters>) =>
    update({ upcomingFilters: { ...filters, ...patch } });

  // Notifiche push: lo stato reale sta nella subscription del browser.
  const [canPush, setCanPush] = useState(false);
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => {
    setCanPush(pushSupported());
    void getPushSubscription().then((sub) => setPushOn(!!sub));
  }, []);

  const togglePush = async (on: boolean) => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (on) {
        const ok = await enablePush();
        setPushOn(ok);
        if (ok) toast.success(t("settings.pushEnabled"));
        else toast.error(t("settings.pushDenied"));
      } else {
        await disablePush();
        setPushOn(false);
      }
    } catch {
      toast.error(t("settings.pushError"));
    } finally {
      setPushBusy(false);
    }
  };

  const testPush = async () => {
    try {
      if ((await sendTestPush()) > 0) toast.success(t("settings.pushTestSent"));
      else toast.error(t("settings.pushError"));
    } catch {
      toast.error(t("settings.pushError"));
    }
  };

  const syncShowStatuses = async () => {
    setSyncing(true);
    try {
      const patches = await buildStatusPatches(state.media);
      if (patches.length === 0) {
        toast.success(t("settings.syncDone"));
        return;
      }
      const CHUNK = 40;
      let next = state;
      for (let i = 0; i < patches.length; i += CHUNK) {
        next = await libraryApi.bulkImport(patches.slice(i, i + CHUNK), undefined, {
          withXp: false,
        });
        queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
      }
      const completed = patches.filter((p) => p.status === "completed").length;
      toast.success(t("settings.syncUpdated", { count: patches.length }), {
        description: completed ? t("settings.syncCompleted", { count: completed }) : undefined,
      });
    } catch {
      toast.error(t("settings.syncError"));
    } finally {
      setSyncing(false);
    }
  };

  const platforms = state.platforms ?? [];

  return (
    <AppShell title={t("settings.title")} back="/profile">
      <section className="mt-7">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.platformsSection")}</h2>
        <p className="-mt-1 mb-3 text-muted-foreground">{t("settings.platformsHint")}</p>
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((p) => {
            const on = platforms.includes(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  update({ platforms: on ? platforms.filter((x) => x !== p) : [...platforms, p] })
                }
                className="pill"
              >
                {p}
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-9">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.streamingSection")}</h2>
        <div className="entries">
          <Toggle
            label={t("settings.newSeries")}
            hint={t("settings.newSeriesHint")}
            checked={filters.newSeries}
            onChange={(v) => setFilter({ newSeries: v })}
          />
          <Toggle
            label={t("settings.seasonPremieres")}
            hint={t("settings.seasonPremieresHint")}
            checked={filters.seasonPremieres}
            onChange={(v) => setFilter({ seasonPremieres: v })}
          />
          <Toggle
            label={t("settings.includeMovies")}
            hint={t("settings.includeMoviesHint")}
            checked={filters.includeMovies}
            onChange={(v) => setFilter({ includeMovies: v })}
          />
        </div>
        {canPush && (
          <div className="entries mt-4">
            <Toggle
              label={t("settings.pushLabel")}
              hint={t("settings.pushHint")}
              checked={pushOn}
              disabled={pushBusy}
              onChange={(v) => void togglePush(v)}
            />
            {pushOn && (
              <button type="button" onClick={() => void testPush()}>
                {t("settings.pushTest")}
              </button>
            )}
          </div>
        )}
      </section>

      <section className="mt-9">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.language")}</h2>
        <LocaleSelect
          value={normalizeLocale(state.language)}
          onChange={(language) => update({ language })}
        />
        <p className="mt-2 text-muted-foreground">{t("settings.languageHint")}</p>
      </section>

      <section className="mt-9">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.librarySection")}</h2>
        <div className="entries">
          <button type="button" disabled={syncing} onClick={() => void syncShowStatuses()}>
            <Text label={t("settings.fixCompletedTitle")} hint={t("settings.fixCompletedHint")} />
            {syncing && <Loader2 className="size-5 animate-spin text-accent" aria-hidden />}
          </button>
          <TvTimeReimportCard />
        </div>
      </section>

      <section className="mt-9">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.account")}</h2>
        <div className="entries">
          <button type="button" disabled={exporting} onClick={() => void exportData()}>
            <span className="flex-1">{t("settings.exportData")}</span>
            {exporting ? (
              <Loader2 className="size-5 animate-spin text-accent" aria-hidden />
            ) : (
              <Download className="size-5 text-accent" aria-hidden />
            )}
          </button>
          <DeleteAccountRow />
        </div>
      </section>

      <section className="mt-9">
        <h2 className="mb-3 text-[1.9rem]">{t("settings.credits")}</h2>
        <p className="mb-5 text-muted-foreground">{t("settings.about")}</p>
        <TmdbAttribution />
      </section>
    </AppShell>
  );
}

function DeleteAccountRow() {
  const { t } = useI18n();
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const word = t("settings.deleteWord");
  const ok = typed.trim().toUpperCase() === word.toUpperCase();

  const confirmDelete = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      await phpAuth.deleteAccount();
      toast.success(t("settings.deleteDone"));
      await signOut();
      window.location.assign("/");
    } catch {
      toast.error(t("settings.deleteError"));
      setBusy(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setTyped("");
      }}
    >
      <AlertDialogTrigger asChild>
        <button type="button" className="text-destructive">
          <span className="flex-1">{t("settings.deleteAccount")}</span>
          <Trash2 className="size-5" aria-hidden />
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("settings.deleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("settings.deleteBody")}</AlertDialogDescription>
        </AlertDialogHeader>
        <label className="grid gap-1.5 text-left font-semibold">
          {t("settings.deleteTypeHint", { word })}
          <span className="field bg-background font-normal">
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
            />
          </span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!ok || busy}
            onClick={(e) => {
              e.preventDefault();
              void confirmDelete();
            }}
            className="bg-destructive text-destructive-foreground"
          >
            {busy ? <Loader2 className="size-5 animate-spin" /> : t("settings.deleteConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Text({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="min-w-0 flex-1 py-1.5">
      {label}
      <span className="block text-[0.9375rem] leading-snug font-normal text-muted-foreground">
        {hint}
      </span>
    </span>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <Text label={label} hint={hint} />
      <span className="switch" aria-hidden />
    </button>
  );
}
