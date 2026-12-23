import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BackOrHome } from "@/components/nerdubbio/BackOrHome";
import { Poster } from "@/components/nerdubbio/Cards";
import { Avatar, personName } from "@/components/nerdubbio/PersonRow";
import { SafetyDialog } from "@/components/nerdubbio/SafetyDialog";
import { useAuthUser } from "@/hooks/use-auth-user";
import { I18nProvider, pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { BLOCKS_KEY, moderationApi, refreshPeople } from "@/lib/php/moderation-client";
import { socialApi, type PublicMediaItem } from "@/lib/php/social-client";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/u/$handle")({
  head: ({ params }) => ({
    meta: [{ title: pageTitle("publicProfile", "it", { handle: params.handle }) }],
  }),
  component: PublicProfilePage,
});

function PublicProfilePage() {
  const [locale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <PublicProfile />
    </I18nProvider>
  );
}

function PublicProfile() {
  const { t } = useI18n();
  const { handle } = Route.useParams();
  useDocumentTitle(t("meta.publicProfile", { handle }));
  const { user, profile: me } = useAuthUser();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["public-profile", handle],
    queryFn: () => socialApi.publicProfile(handle),
    retry: 1,
  });
  const qc = useQueryClient();
  const unblock = useMutation({
    mutationFn: () => moderationApi.unblock(handle),
    onSuccess: (blocks) => {
      qc.setQueryData(BLOCKS_KEY, blocks);
      refreshPeople(qc);
      toast.success(t("safety.unblockDone"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const panel = useRef<HTMLDivElement>(null);
  const befriend = useMutation({
    mutationFn: () => socialApi.friendRequest(handle),
    onSuccess: () => {
      refreshPeople(qc);
      panel.current?.focus({ preventScroll: true });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const mine = me?.handle === handle;
  const closed = !!data && (data.private || data.blocked);

  return (
    <main
      data-focus-home
      tabIndex={-1}
      className="outline-none px-safe pt-safe mx-auto min-h-dvh max-w-md pb-12"
    >
      <BackOrHome home={user ? "/app" : "/"} />

      {isLoading && <p className="panel animate-pulse">{t("common.loading")}</p>}
      {isError && (
        <>
          <h1 className="mt-6 text-[3.1rem] leading-[0.95]">{t("publicProfile.notFound")}</h1>
          <p className="mt-2 mb-6 text-lg text-accent">
            {t("publicProfile.notFoundHint", { handle })}
          </p>
          <Link to={user ? "/amici" : "/"} className="btn-main">
            {t(user ? "account.friends" : "common.goHome")}
          </Link>
        </>
      )}

      {data && (
        <>
          <header className="mt-4 flex items-center gap-4">
            <Avatar person={data} className="size-20 text-3xl" />
            <div className="min-w-0">
              <h1 className="text-[2.6rem] leading-[0.95] break-words">{personName(data)}</h1>
              <p className="mt-1 text-muted-foreground">@{data.handle}</p>
            </div>
          </header>
          {data.bio && <p className="mt-4 leading-relaxed break-words">{data.bio}</p>}
          {closed && (
            <div ref={panel} tabIndex={-1} className="panel mt-6 outline-none">
              <p className="text-lg font-bold">
                {t(data.blocked ? "publicProfile.blockedHint" : "publicProfile.private")}
              </p>
              {!data.blocked && (
                <p className="mt-1 text-muted-foreground">{t("publicProfile.privateHint")}</p>
              )}
              {!data.blocked && data.friendship === "pending_out" && (
                <p className="mt-3 font-semibold">{t("friends.pending")}</p>
              )}
              {!data.blocked && data.friendship === "pending_in" && (
                <Link to="/amici" className="btn-line mt-3">
                  {t("friends.accept", { name: personName(data) })}
                </Link>
              )}
              {user && !data.blocked && data.friendship === null && (
                <button
                  type="button"
                  disabled={befriend.isPending}
                  onClick={() => befriend.mutate()}
                  className="btn-main mt-3"
                >
                  {t("publicProfile.askFriend")}
                </button>
              )}
              {data.blocked && (
                <button
                  type="button"
                  disabled={unblock.isPending}
                  onClick={() => unblock.mutate()}
                  className="btn-line mt-3"
                >
                  {t("safety.unblock")}
                </button>
              )}
            </div>
          )}
          {!closed && (
            <dl className="numbers mt-6">
              {(
                [
                  [data.level, t("publicProfile.level")],
                  [data.xp, "XP"],
                  [data.streak, t("publicProfile.streak")],
                ] as const
              ).map(([value, label]) => (
                <div key={label} className="flex flex-col-reverse justify-end">
                  <dt className="leading-tight text-muted-foreground">{label}</dt>
                  <dd>
                    <b>{value}</b>
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {mine && (
            <Link to="/profile" className="btn-line mt-6">
              {t("publicProfile.editProfile")}
            </Link>
          )}
          {!closed && data.watching.length === 0 && data.topRated.length === 0 && (
            <p className="mt-9 text-muted-foreground">{t("publicProfile.empty")}</p>
          )}
          <Titles title={t("publicProfile.watching")} items={data.watching} />
          <Titles title={t("publicProfile.topRated")} items={data.topRated} rated />
          {user && !mine && !data.blocked && (
            <SafetyDialog kind="profile" target={handle} person={data}>
              <button type="button" className="mt-9 min-h-11 font-semibold text-muted-foreground">
                {t("safety.title")}
              </button>
            </SafetyDialog>
          )}
          {!user && (
            <Link to="/auth" search={{ mode: "signup" }} className="btn-main mt-10">
              {t("landing.start")}
            </Link>
          )}
        </>
      )}
    </main>
  );
}

function Titles({
  title,
  items,
  rated,
}: {
  title: string;
  items: PublicMediaItem[];
  rated?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mt-9">
      <h2 className="mb-3 text-[1.9rem]">{title}</h2>
      <div className="grid grid-cols-3 gap-x-3 gap-y-5">
        {items.map((item) => (
          <Link
            key={item.id}
            to="/media/$type/$id"
            params={{
              type: item.type ?? (item.id.startsWith("movie-") ? "movie" : "tv"),
              id: item.id,
            }}
            className="min-w-0"
          >
            <span className="relative block">
              <Poster src={item.posterUrl} title={item.title ?? ""} />
              {rated && item.rating != null && (
                <span className="absolute top-1.5 left-1.5 rounded-lg bg-background px-1.5 py-0.5 text-sm font-bold text-primary tabular-nums">
                  {item.rating}
                </span>
              )}
            </span>
            <span className="mt-1.5 line-clamp-2 text-sm leading-tight font-semibold break-words">
              {item.title}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
