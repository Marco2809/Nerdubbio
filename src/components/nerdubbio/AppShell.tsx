import { useEffect, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { scheduleAllReminders } from "@/lib/reminders";
import { useAuthUser } from "@/hooks/use-auth-user";
import { useFriendRequestCount } from "@/hooks/use-friend-requests-count";
import { useDocumentTitle, useI18n } from "@/lib/i18n";
import { useSmartBack } from "@/lib/media-nav";
import { BottomNav } from "./BottomNav";
import { Wordmark } from "./Wordmark";

type Props = {
  children: ReactNode;
  title?: string;
  /** Riga informativa sotto il titolo: solo se dice qualcosa. */
  subtitle?: string;
  right?: ReactNode;
  hideNav?: boolean;
  /** Pagina interna: al posto del marchio c'è «Indietro», con questa pagina di ripiego. */
  back?: string;
};

export function AppShell({ children, title, subtitle, right, hideNav, back }: Props) {
  const { t } = useI18n();
  useDocumentTitle(title);
  useEffect(() => {
    scheduleAllReminders();
  }, []);
  return (
    <div className={hideNav ? "min-h-dvh pb-8" : "min-h-dvh pb-32"}>
      <main className="px-safe pt-safe mx-auto max-w-md">
        <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
          {back ? (
            <BackButton fallback={back} />
          ) : (
            <Link
              to="/app"
              aria-label={`${t("brand.name")} home`}
              className="inline-flex min-h-11 items-center"
            >
              <Wordmark withIcon />
            </Link>
          )}
          {!back && <AccountLink />}
        </div>
        {(title || right) && (
          <header className="mb-4 mt-2">
            <div className="flex items-center justify-between gap-3">
              {title && (
                <h1 className="min-w-0 text-[2.9rem] leading-[0.95] break-words">{title}</h1>
              )}
              {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
            </div>
            {subtitle && <p className="mt-2 text-muted-foreground">{subtitle}</p>}
          </header>
        )}
        {children}
      </main>
      {!hideNav && <BottomNav />}
    </div>
  );
}

export function BackButton({
  fallback = "/app",
  onClick,
}: {
  fallback?: string;
  onClick?: () => void;
}) {
  const { t } = useI18n();
  const goBack = useSmartBack(fallback);
  return (
    <button
      type="button"
      onClick={onClick ?? goBack}
      className="-ml-1 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold"
    >
      <ChevronLeft className="size-6" aria-hidden />
      {t("common.back")}
    </button>
  );
}

function AccountLink() {
  const { t } = useI18n();
  const { user, profile } = useAuthUser();
  const requests = useFriendRequestCount();
  if (!user) return null;

  const initial = (profile?.display_name || profile?.handle || user.email || "N")
    .charAt(0)
    .toUpperCase();
  const label =
    t("account.profile") +
    (requests > 0 ? `, ${t("nav.friendRequests", { count: requests })}` : "");

  return (
    <Link to="/profile" aria-label={label} className="relative block size-11 shrink-0">
      <span className="grid size-full place-items-center overflow-hidden rounded-full bg-surface-2 font-bold">
        {profile?.avatar_url ? (
          <img src={profile.avatar_url} alt="" className="size-full object-cover" />
        ) : (
          initial
        )}
      </span>
      {requests > 0 && (
        <span
          aria-hidden
          className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full border-2 border-background bg-destructive px-1 text-xs font-bold leading-none text-destructive-foreground"
        >
          {requests > 9 ? "9+" : requests}
        </span>
      )}
    </Link>
  );
}
