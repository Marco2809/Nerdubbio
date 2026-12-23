import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Copy, MessageCircle } from "lucide-react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { CardBack, Poster } from "@/components/nerdubbio/Cards";
import { DuoHost, DuoResult } from "@/components/nerdubbio/Duo";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { useAuth } from "@/lib/auth";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import { duoApi } from "@/lib/php/duo-client";
import {
  duoCards,
  duoPool,
  whatsappInvite,
  type DuoFilter,
  type DuoSession,
} from "@/lib/recommendation/duo";
import { fetchDubbioPool, verifyFirstSeasons } from "@/lib/recommendation/dubbio-pool";
import { buildNerdacoloUserContext, rememberPick } from "@/lib/recommendation/nerdacoloEngine";
import { useUserStore } from "@/lib/user-store";

export const Route = createFileRoute("/_authenticated/coppia")({ component: Couple });

function Couple() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { state, loading, libraryError } = useUserStore();
  const client = useQueryClient();
  const key = ["duo", user?.id];
  const query = useQuery({
    queryKey: key,
    queryFn: duoApi.current,
    retry: 1,
    refetchInterval: (q) => (q.state.data?.session?.matches === null ? 5000 : false),
  });
  const session = query.data?.session;
  const { refetch } = query;
  const [confirm, setConfirm] = useState(false);
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!session) return;
    if (session.matches?.length) rememberPick(user?.id, session.cards[session.matches[0]].key);
    const timer = setTimeout(
      () => void refetch(),
      Math.max(1000, session.expires * 1000 - Date.now() + 500),
    );
    return () => clearTimeout(timer);
  }, [session, user?.id, refetch]);

  async function load(filter: DuoFilter) {
    const profile = buildNerdacoloUserContext(state, user?.id);
    const pool = await fetchDubbioPool(filter.mode, profile, filter.mood, localeToBcp47(locale));
    const filtered = duoPool(pool, profile, filter);
    return filtered ? duoCards(await verifyFirstSeasons(filtered)) : [];
  }

  async function close() {
    if (!session) return;
    setClosing(true);
    try {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, await duoApi.revoke(session.invite));
      setConfirm(false);
      setFailed(false);
      window.scrollTo(0, 0);
    } catch {
      setFailed(true);
    } finally {
      setClosing(false);
    }
  }

  return (
    <AppShell hideNav back="/app" title={session ? undefined : t("duo.title")}>
      {query.isError || failed || (!session && libraryError) ? (
        <p role="alert" className="mb-4 rounded-2xl bg-foreground p-4 font-semibold text-background">
          {t("duo.error")}{" "}
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => window.location.reload()}
          >
            {t("common.retry")}
          </button>
        </p>
      ) : null}
      {session ? (
        <>
          {session.matches ? (
            <DuoResult
              cards={session.cards}
              matches={session.matches}
              details={(card) => {
                const [type, id] = card.key.split("-");
                return (
                  <Link to="/media/$type/$id" params={{ type, id }} className="btn-main">
                    {t("duo.details")}
                  </Link>
                );
              }}
            />
          ) : (
            <ShareInvite session={session} />
          )}
          {confirm ? (
            <div className="mt-6 space-y-3">
              <p>{t("duo.confirmClose")}</p>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-line" disabled={closing} onClick={() => setConfirm(false)}>
                  {t("common.cancel")}
                </button>
                <button className="btn-line text-destructive" disabled={closing} onClick={close}>
                  {t("common.close")}
                </button>
              </div>
            </div>
          ) : (
            <button
              className="mt-3 min-h-11 w-full font-semibold text-accent"
              onClick={() => setConfirm(true)}
            >
              {t(session.matches ? "duo.restart" : "duo.revoke")}
            </button>
          )}
        </>
      ) : query.isPending || loading ? (
        <p role="status">{t("common.loading")}</p>
      ) : (
        !libraryError &&
        !query.isError && (
          <DuoHost
            load={load}
            submit={async (cards, votes) => {
              await client.cancelQueries({ queryKey: key });
              try {
                client.setQueryData(key, await duoApi.create(cards, votes));
              } catch (e) {
                void query.refetch();
                throw e;
              }
            }}
            platforms={
              <Link
                to="/settings"
                className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2"
              >
                <span>{state.platforms?.join(", ") || t("duo.services")}</span>
                <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
              </Link>
            }
          />
        )
      )}
      <TmdbAttribution compact className="mt-8" />
    </AppShell>
  );
}

function ShareInvite({ session }: { session: DuoSession }) {
  const { t, locale } = useI18n();
  const [copy, setCopy] = useState<"ok" | "manual" | null>(null);
  const url = window.location.origin + "/invito#" + session.invite;
  const time = new Date(session.expires * 1000).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const card = session.cards[0];
  return (
    <section className="text-center">
      <span className="card-pair" aria-hidden="true">
        {card ? <Poster src={card.image} title={card.title} /> : <CardBack />}
        <CardBack />
      </span>
      <h1 className="text-[3rem] leading-[0.95]">{t("duo.invite")}</h1>
      <p className="mx-auto mt-3 max-w-[36ch] text-muted-foreground">
        {t("duo.shareHint", { time })}
      </p>
      <div className="mt-6 grid gap-2.5">
        <a
          className="btn-main"
          href={whatsappInvite(t("duo.message"), url)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <MessageCircle aria-hidden />
          {t("duo.whatsapp")}
        </a>
        <button
          type="button"
          className="btn-line"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopy("ok");
            } catch {
              setCopy("manual");
            }
          }}
        >
          <Copy aria-hidden />
          {t(copy === "ok" ? "duo.copied" : "duo.copy")}
        </button>
        {copy === "manual" && (
          <label className="field">
            <input
              readOnly
              aria-label={t("duo.copy")}
              onFocus={(e) => e.target.select()}
              value={url}
            />
          </label>
        )}
      </div>
      <p role="status" className="mt-5">
        {t("duo.wait")}
      </p>
    </section>
  );
}
