import {
  createFileRoute,
  Link,
  useNavigate,
  useRouter,
  type LinkProps,
} from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BadgeCheck, ChevronRight, Lock, LogOut } from "lucide-react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { useUserStore, computeStats } from "@/lib/user-store";
import { useAuthUser } from "@/hooks/use-auth-user";
import { useFriendRequestCount } from "@/hooks/use-friend-requests-count";
import { countFavorites } from "@/lib/library-display";
import { useI18n, pageTitle } from "@/lib/i18n";
import { MODERATION_KEY, moderationApi } from "@/lib/php/moderation-client";
import { toast } from "@/lib/toast";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({ meta: [{ title: pageTitle("profile") }] }),
  component: Profile,
});

const BADGE_KEYS = [
  { code: "primo-dubbio", titleKey: "profile.badgeFirstQuest" },
  { code: "serial-watcher", titleKey: "profile.badgeSerialWatcher" },
  { code: "binge-warrior", titleKey: "profile.badgeBingeWarrior" },
  { code: "plot-twist", titleKey: "profile.badgePlotTwist" },
  { code: "sci-fi", titleKey: "profile.badgeSciFi" },
  { code: "comfort", titleKey: "profile.badgeComfort" },
] as const;

function Profile() {
  const { t } = useI18n();
  const { state } = useUserStore();
  const { user, profile } = useAuthUser();
  const requests = useFriendRequestCount();
  const stats = computeStats(state);
  const media = Object.values(state.media);
  const favorites = countFavorites(state.media);
  const name = profile?.display_name || profile?.handle || t("profile.title");
  const { signOut, user: account } = useAuth();
  const admin = !!account?.roles?.includes("admin");
  const moderation = useQuery({
    queryKey: MODERATION_KEY,
    queryFn: () => moderationApi.queue(),
    enabled: admin,
  });
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await signOut();
    toast.success(t("account.signOutToast"));
    await router.invalidate();
    void navigate({ to: "/auth", replace: true });
  }

  const now = new Date();
  const trailerYear =
    now.getMonth() === 11 && now.getDate() >= 15
      ? now.getFullYear()
      : now.getMonth() === 0
        ? now.getFullYear() - 1
        : null;

  return (
    <AppShell back="/app" title={name}>
      <div className="numbers">
        <Link to="/watchlist" search={{ tab: "completed" }}>
          <b>{stats.watched}</b>
          {t("profile.watched")}
        </Link>
        <Link to="/watchlist" search={{ tab: "watching" }}>
          <b>{media.filter((m) => m.status === "watching").length}</b>
          {t("profile.inProgress")}
        </Link>
        <Link to="/statistiche">
          <b>{stats.hours}</b>
          {t("profile.hours")}
        </Link>
      </div>
      <p className="mt-4 text-muted-foreground">
        {t("profile.levelXp", { level: state.level, xp: state.xp })}
        {state.streak > 0 && `, ${t("profile.streakDays", { n: state.streak }).toLowerCase()}`}
      </p>

      <nav className="entries mt-6">
        {/* Da metà dicembre a fine gennaio il trailer dell'anno si trova subito. */}
        {trailerYear && <Entry to="/statistiche">{t("year.open", { year: trailerYear })}</Entry>}
        <Entry to="/statistiche">{t("profile.bingeStats")}</Entry>
        <Entry to="/collezione">{t("cards.title")}</Entry>
        <Entry to="/watchlist" search={{ tab: "favorite" }} note={favorites || undefined}>
          {t("profile.favorites")}
        </Entry>
        <Entry to="/amici" alert={requests || undefined}>
          {t("profile.friends")}
        </Entry>
        <Entry to="/gruppo">{t("profile.groupQuest")}</Entry>
        {profile?.handle && (
          <Entry to="/u/$handle" params={{ handle: profile.handle }}>
            {t("profile.publicProfile")}
          </Entry>
        )}
      </nav>

      <nav className="entries mt-4">
        <Entry to="/settings">{t("account.settings")}</Entry>
        {admin && (
          <Entry to="/moderazione" alert={moderation.data?.items.length || undefined}>
            {t("moderation.title")}
          </Entry>
        )}
        <Entry to="/da-tvtime">{t("profile.tvTime")}</Entry>
        <button type="button" onClick={() => void handleSignOut()}>
          <span className="flex-1">{t("account.signOut")}</span>
          <LogOut className="size-5 text-accent" aria-hidden />
        </button>
      </nav>

      <section className="mt-9">
        <h2 className="mb-2 text-[1.9rem]">{t("profile.achievements")}</h2>
        <ul>
          {BADGE_KEYS.filter(
            (b) => b.code === "primo-dubbio" || state.achievements.includes(b.code),
          ).map((b) => {
            const unlocked = state.achievements.includes(b.code);
            const Icon = unlocked ? BadgeCheck : Lock;
            return (
              <li key={b.code} className="flex min-h-11 items-center gap-3">
                <Icon
                  className={`size-6 shrink-0 ${unlocked ? "text-primary" : "text-muted-foreground"}`}
                  aria-hidden
                />
                <span className={unlocked ? "font-semibold" : "text-muted-foreground"}>
                  {t(b.titleKey)}
                  <span className="sr-only">
                    , {t(unlocked ? "profile.unlocked" : "profile.locked")}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </AppShell>
  );
}

function Entry({
  children,
  note,
  alert,
  ...link
}: LinkProps & { children: ReactNode; note?: number; alert?: number }) {
  return (
    <Link {...link}>
      <span className="flex-1">{children}</span>
      {note != null && <span className="text-muted-foreground tabular-nums">{note}</span>}
      {alert != null && (
        <span className="grid h-6 min-w-6 place-items-center rounded-full bg-destructive px-1.5 text-sm font-bold text-destructive-foreground">
          {alert}
        </span>
      )}
      <ChevronRight className="size-5 text-accent" aria-hidden />
    </Link>
  );
}
