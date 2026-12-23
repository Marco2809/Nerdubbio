import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DuoBallot, DuoResult } from "@/components/nerdubbio/Duo";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { Wordmark } from "@/components/nerdubbio/Wordmark";
import { I18nProvider, normalizeLocale, useI18n } from "@/lib/i18n";
import { duoApi, guestReceipt } from "@/lib/php/duo-client";
import type { DuoSession } from "@/lib/recommendation/duo";

export const Route = createFileRoute("/invito")({
  ssr: false,
  head: () => ({
    meta: [
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Invitation,
});

function Invitation() {
  const invite = useLocation({ select: (l) => l.hash.replace(/^#/, "") });
  return (
    <I18nProvider locale={normalizeLocale(navigator.language.slice(0, 2))}>
      <Guest key={invite} invite={invite} />
    </I18nProvider>
  );
}

function Guest({ invite }: { invite: string }) {
  const { t } = useI18n();
  const valid = /^[0-9a-f]{48}$/.test(invite);
  const [receipt] = useState(() => (valid ? guestReceipt(invite) : ""));
  const [vote, setVote] = useState<DuoSession | null | undefined>();
  const query = useQuery({
    queryKey: ["duo-guest", invite, receipt],
    queryFn: () => duoApi.guest(invite, receipt),
    enabled: valid,
    retry: 1,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.session ? 30000 : false),
  });
  const session = query.data?.session === null ? null : (vote ?? query.data?.session);
  const closed = !valid || session === null || vote === null;
  const { refetch } = query;

  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => void refetch(),
      Math.max(1000, session.expires * 1000 - Date.now() + 500),
    );
    return () => clearTimeout(timer);
  }, [session, refetch]);

  return (
    <main className="px-safe pt-safe mx-auto max-w-md pb-10">
      <Link to="/" className="mb-3 inline-flex min-h-11 items-center">
        <Wordmark withIcon />
      </Link>
      {!session?.matches && <h1 className="mb-3 text-[2.9rem]">{t("duo.title")}</h1>}
      {closed ? (
        <p role="alert">{t("duo.closed")}</p>
      ) : session ? (
        session.matches ? (
          <DuoResult cards={session.cards} matches={session.matches} />
        ) : (
          <>
            <p className="mb-3 text-muted-foreground">{t("duo.guestIntro")}</p>
            <DuoBallot
              cards={session.cards}
              label={t("duo.send")}
              submit={async (choices) =>
                setVote((await duoApi.guest(invite, receipt, choices)).session)
              }
            />
          </>
        )
      ) : query.isError ? (
        <button className="btn-line" onClick={() => void query.refetch()}>
          {t("duo.error")} {t("common.retry")}
        </button>
      ) : (
        <p>{t("common.loading")}</p>
      )}
      <TmdbAttribution compact className="mt-10" />
    </main>
  );
}
