import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { getToken } from "@/lib/php/client";
import { useAuth } from "@/lib/auth";
import { LocalMigrationDialog } from "@/components/nerdubbio/LocalMigrationDialog";
import { CelebrationModal } from "@/components/nerdubbio/CelebrationModal";
import { I18nProvider, normalizeLocale, useI18n } from "@/lib/i18n";
import { useUserStore } from "@/lib/user-store";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    if (typeof window === "undefined") return;
    if (!getToken()) {
      throw redirect({ to: "/auth", search: { redirect: window.location.pathname } });
    }
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user, loading, unreachable, refreshUser } = useAuth();
  const { state } = useUserStore();

  if (loading) {
    return (
      <I18nProvider locale={normalizeLocale(state.language)}>
        <AuthLoadingScreen />
      </I18nProvider>
    );
  }

  if (!user && unreachable) {
    return (
      <I18nProvider locale={normalizeLocale(state.language)}>
        <UnreachableScreen onRetry={() => void refreshUser()} />
      </I18nProvider>
    );
  }

  if (!user) {
    window.location.assign("/auth");
    return null;
  }

  return (
    <I18nProvider locale={normalizeLocale(state.language)}>
      <LocalMigrationDialog />
      <CelebrationModal />
      <Outlet />
    </I18nProvider>
  );
}

function UnreachableScreen({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  useEffect(() => {
    window.addEventListener("online", onRetry);
    return () => window.removeEventListener("online", onRetry);
  }, [onRetry]);
  return (
    <div
      role="alert"
      className="min-h-screen grid place-content-center gap-4 bg-background px-safe text-center"
    >
      <p className="text-sm">{t("duo.error")}</p>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 rounded-2xl border border-border bg-surface px-6 text-sm font-semibold"
      >
        {t("auth.retry").replace(/\.$/, "")}
      </button>
    </div>
  );
}

function AuthLoadingScreen() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen grid place-items-center bg-background">
      <div className="text-sm text-muted-foreground animate-pulse">{t("common.loading")}</div>
    </div>
  );
}
