import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { DuoBallot, DuoFilters } from "@/components/nerdubbio/Duo";
import {
  NightAlert,
  NightClose,
  NightHand,
  NightPage,
  NightPeople,
  NightResult,
  NightWait,
  OneField,
} from "@/components/nerdubbio/Night";
import { useAuth } from "@/lib/auth";
import { localeToBcp47, pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import {
  nightApi,
  NightError,
  NIGHT_CARDS,
  NIGHT_CODE,
  revealMs,
  type NightRoom,
} from "@/lib/php/serata-client";
import { uniqueServices } from "@/lib/platforms";
import { duoCards, duoPool, type DuoFilter } from "@/lib/recommendation/duo";
import { fetchDubbioPool, verifyFirstSeasons } from "@/lib/recommendation/dubbio-pool";
import { buildNerdacoloUserContext, rememberPick } from "@/lib/recommendation/nerdacoloEngine";
import { useUserStore } from "@/lib/user-store";

export const Route = createFileRoute("/serata/$code")({
  ssr: false,
  head: () => ({
    meta: [{ title: pageTitle("serata") }, { name: "robots", content: "noindex,nofollow" }],
  }),
  component: NightRoute,
});

function NightRoute() {
  const code = Route.useParams().code.toUpperCase();
  return (
    <NightPage>
      {NIGHT_CODE.test(code) ? <Night key={code} code={code} /> : <Over text="night.badCode" />}
    </NightPage>
  );
}

function Over({ text }: { text: string }) {
  const { t } = useI18n();
  useDocumentTitle(t("meta.serata"));
  return (
    <>
      <h1 className="mt-2 mb-6 text-[2.9rem]">{t(text)}</h1>
      <Link to="/serata" className="btn-main">
        {t("night.title")}
      </Link>
    </>
  );
}

/** Dopo un cambio di schermata si riparte dal titolo: lo legge anche chi non vede. */
function focusTitle() {
  const title = document.querySelector<HTMLElement>(".night h1");
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

/** Il verdetto arriva subito ai telefoni, ma si legge solo dopo che la TV l'ha svelato. */
function useRevealed(room: NightRoom | null | undefined): boolean {
  const { phase, round = 0 } = room ?? {};
  const cards = room?.table.length ?? 0;
  const watched = useRef(0);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!phase) return;
    if (phase !== "end") {
      watched.current = round;
      return;
    }
    const wait = watched.current === round ? revealMs(cards) : 0;
    const timer = setTimeout(() => setShown(round), wait);
    return () => clearTimeout(timer);
  }, [phase, round, cards]);
  return phase === "end" && shown === round;
}

function Night({ code }: { code: string }) {
  const { t } = useI18n();
  useDocumentTitle(t("meta.serata"));
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const key = ["night", code];
  const query = useQuery({
    queryKey: key,
    queryFn: () => nightApi("state", code),
    retry: 1,
    staleTime: 0,
    refetchInterval: 2000,
  });
  const room = query.data;
  const [error, setError] = useState("");
  const [entered, setEntered] = useState(false);
  const revealed = useRevealed(room);
  const phase = room?.phase;
  const inside = !!room?.me;
  const left = room?.me?.left;
  const over = entered && !room;
  const host = room?.me?.id === 0 && !!user;
  const winner = room?.result?.win ? room.table[room.result.order[0]].key : undefined;

  useEffect(() => {
    if (inside) setEntered(true);
  }, [inside]);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (phase) focusTitle();
  }, [phase, inside, left, revealed, over]);
  useEffect(() => {
    if (host && winner) rememberPick(user?.id, winner);
  }, [host, winner, user?.id]);

  // Chi invita può andare avanti senza aspettare: chi resta indietro lo deve sapere.
  const acted = useRef(false);
  const before = useRef({ phase, done: true });
  const [skipped, setSkipped] = useState(false);
  const done = room?.me?.done ?? true;
  useEffect(() => {
    if (before.current.phase !== phase) {
      const forced = !before.current.done && !acted.current && !host;
      setSkipped(forced && (phase === "vote" || phase === "end"));
    }
    acted.current = false;
    before.current = { phase, done };
  }, [phase, done, left, host]);

  // Le carte già viste sulla TV stasera non tornano alla mano dopo.
  const played = useRef(new Set<string>());
  useEffect(() => room?.table.forEach((c) => played.current.add(c.key)), [room?.table]);

  /** Manda un'azione e mostra subito lo stato nuovo. `hold` lascia finire l'animazione della carta. */
  async function act(action: Parameters<typeof nightApi>[0], data = {}, hold = 0) {
    setError("");
    try {
      await client.cancelQueries({ queryKey: key });
      const [next] = await Promise.all([
        nightApi(action, code, data),
        new Promise((done) => setTimeout(done, hold)),
      ]);
      await client.cancelQueries({ queryKey: key });
      acted.current = true;
      client.setQueryData(key, next);
      return true;
    } catch (e) {
      const known = e instanceof NightError ? `night.${e.message}` : "";
      // «Troppo poche carte» vuol dire due cose: nel mazzo, oppure sul tavolo.
      const text =
        known === "night.few_cards" && phase === "hand"
          ? "night.few_table"
          : known === "night.few_players"
            ? "night.needTwo"
            : known;
      setError(text && t(text) !== text ? t(text) : t("duo.error"));
      void query.refetch();
      return false;
    }
  }
  const next = () => void act("next", { from: phase });
  const alert = error && (
    <div className="mb-4">
      <NightAlert>{error}</NightAlert>
    </div>
  );

  if (query.isPending || (room === null && loading)) {
    return <p role="status">{t("common.loading")}</p>;
  }
  if (room === undefined) {
    return (
      <button type="button" className="btn-line" onClick={() => void query.refetch()}>
        {t("duo.error")} {t("common.retry")}
      </button>
    );
  }
  if (!room) {
    if (entered) return <Over text="night.unavailable" />;
    return (
      <>
        <h1 className="mt-2 text-[2.9rem]">{t(user ? "night.openTitle" : "night.loginTitle")}</h1>
        <p className="mt-2 mb-6 text-muted-foreground">
          {t(user ? "night.openHint" : "night.loginHint", { code })}
        </p>
        {alert}
        {user ? (
          <OneField
            label={t("night.name")}
            action={t("night.open")}
            initial={(user.display_name || user.handle).split(" ")[0].slice(0, 14)}
            invalid={!!error}
            submit={async (name) => void (await act("open", { name }))}
          />
        ) : (
          <Link to="/auth" search={{ redirect: `/serata/${code}` }} className="btn-main">
            {t("night.login")}
          </Link>
        )}
        <Link
          to="/serata"
          className="mt-3 grid min-h-11 place-items-center font-semibold text-accent"
        >
          {t("night.other")}
        </Link>
      </>
    );
  }

  const { me } = room;
  const dealer = room.players[0].name;
  if (!me) {
    return room.phase === "lobby" ? (
      <>
        <h1 className="mt-2 text-[2.9rem]">{t("night.joinTitle")}</h1>
        <p className="mt-2 mb-6 text-muted-foreground">{t("night.joinHint", { name: dealer })}</p>
        {alert}
        <OneField
          label={t("night.name")}
          action={t("night.join")}
          initial={user ? (user.display_name || user.handle).split(" ")[0].slice(0, 14) : ""}
          invalid={!!error}
          submit={async (name) => void (await act("join", { name }))}
        />
      </>
    ) : (
      <NightWait
        title={t(entered ? "night.outTitle" : "night.joinTitle")}
        text={t(entered ? "night.outHint" : "night.started")}
      />
    );
  }

  return (
    <>
      {alert}
      {skipped && (
        <p role="status" className="mb-4 rounded-2xl bg-surface p-4">
          {t("night.skipped", { name: dealer })}
        </p>
      )}
      {room.phase === "lobby" &&
        (host ? (
          <Deal room={room} act={act} played={played.current} />
        ) : (
          <>
            <NightWait title={t("night.inside")} text={t("night.waitDeal", { name: dealer })} />
            <NightPeople room={room} />
          </>
        ))}
      {room.phase === "hand" &&
        (me.left > 0 ? (
          <NightHand
            key={me.left}
            room={{ ...room, me }}
            play={(card) => act("play", { card }, 400)}
          />
        ) : (
          <NightWait
            title={t("night.playedTitle")}
            text={t("night.watch")}
            room={room}
            skip={host ? next : undefined}
          />
        ))}
      {room.phase === "vote" &&
        (me.done ? (
          <NightWait
            title={t("night.votedTitle")}
            text={t("night.watch")}
            room={room}
            skip={host ? next : undefined}
          />
        ) : (
          <>
            <h1 className="sr-only">{t("night.voteTitle")}</h1>
            <DuoBallot
              cards={room.table}
              label={t("night.send")}
              rule={t("night.rule")}
              note={t("night.secret")}
              submit={async (votes) => void (await act("vote", { votes }))}
            />
          </>
        ))}
      {room.phase === "end" &&
        (room.result && revealed ? (
          <NightResult
            room={{ ...room, result: room.result }}
            details={(card) => {
              const [type, id] = card.key.split("-");
              return user ? (
                <Link to="/media/$type/$id" params={{ type, id }} className="btn-main">
                  {t("duo.details")}
                </Link>
              ) : (
                <Link to="/" className="btn-main">
                  {t("night.discover")}
                </Link>
              );
            }}
          >
            {host ? (
              <button type="button" className={winner ? "btn-line" : "btn-main"} onClick={next}>
                {t("night.again")}
              </button>
            ) : (
              <p className="text-center text-muted-foreground">
                {t("night.hostTurn", { name: dealer })}
              </p>
            )}
          </NightResult>
        ) : (
          <NightWait title={t("night.revealTitle")} text={t("night.revealHint")} />
        ))}
      {host && (
        <NightClose
          close={() =>
            void act("close").then((closed) => closed && void navigate({ to: "/serata" }))
          }
        />
      )}
    </>
  );
}

/** Chi invita vede chi è entrato, sceglie che carte mettere nel mazzo e le dà. */
function Deal({
  room,
  act,
  played,
}: {
  room: NightRoom;
  act: (action: "deal" | "kick" | "close", data?: object) => Promise<boolean>;
  played: Set<string>;
}) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { state, loading, libraryError } = useUserStore();
  const alone = room.players.length < 2;
  const navigate = useNavigate();
  // La TV si fa viva entro pochi secondi: se tace, il codice scritto non è il suo.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 6000);
    return () => clearTimeout(timer);
  }, []);

  async function start(filter: DuoFilter) {
    const profile = buildNerdacoloUserContext(state, user?.id);
    const pool = await fetchDubbioPool(filter.mode, profile, filter.mood, localeToBcp47(locale));
    const filtered = duoPool(pool, profile, filter);
    const all = filtered
      ? duoCards(await verifyFirstSeasons(filtered, 36), false, NIGHT_CARDS + played.size)
      : [];
    const fresh = all.filter((c) => !played.has(c.key));
    const cards = (fresh.length < room.players.length * 2 ? all : fresh).slice(0, NIGHT_CARDS);
    if (cards.length < room.players.length * 2) return t("night.few_cards");
    await act("deal", {
      cards: cards.map((c) => ({ ...c, services: uniqueServices(c.services) })),
    });
  }

  return (
    <>
      <h1 className="mt-2 text-[2.9rem]">{t("night.dealTitle")}</h1>
      <p className="mt-2 text-muted-foreground">{t("night.dealHint")}</p>
      {!room.tv && waited && (
        <div className="mt-4 grid gap-2.5">
          <NightAlert>{t("night.noTv", { code: room.code })}</NightAlert>
          <button
            type="button"
            className="btn-line"
            onClick={() => void act("close").then((ok) => ok && void navigate({ to: "/serata" }))}
          >
            {t("night.other")}
          </button>
        </div>
      )}
      <NightPeople
        room={room}
        kick={(player) => void act("kick", { player }).then((ok) => ok && focusTitle())}
      />
      {alone && <p className="mt-3">{t("night.needTwo")}</p>}
      <div className="mt-6">
        {libraryError ? (
          <NightAlert>{t("duo.error")}</NightAlert>
        ) : (
          <DuoFilters
            start={start}
            label={t("night.dealTitle")}
            disabled={alone || loading}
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
        )}
      </div>
    </>
  );
}
