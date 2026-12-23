import { useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { I18nProvider, normalizeLocale, useI18n } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import type { NightRoom } from "@/lib/php/serata-client";
import type { DuoCard } from "@/lib/recommendation/duo";
import { useUserStore } from "@/lib/user-store";
import { cn } from "@/lib/utils";
import { BackButton } from "./AppShell";
import { CardPair, Poster } from "./Cards";
import { ConfirmDialog } from "./ConfirmDialog";
import { Facts } from "./Duo";
import { TmdbAttribution } from "./TmdbAttribution";

/** La serata si apre anche senza account: lingua dell'utente se c'è, altrimenti del telefono. */
export function NightPage({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { state } = useUserStore();
  const [guest] = useGuestLocale();
  return (
    <I18nProvider locale={user ? normalizeLocale(state.language) : guest}>
      <main className="night px-safe pt-safe mx-auto min-h-dvh max-w-md pb-10">
        <BackButton fallback={user ? "/app" : "/"} />
        {children}
        <TmdbAttribution compact className="mt-10" />
      </main>
    </I18nProvider>
  );
}

export function NightAlert({ children }: { children: ReactNode }) {
  return (
    <p
      id="night-alert"
      role="alert"
      className="rounded-2xl bg-foreground p-4 font-semibold text-background"
    >
      {children}
    </p>
  );
}

/** Un campo e un bottone: il codice sulla TV, oppure il proprio nome. */
export function OneField({
  label,
  action,
  initial = "",
  code,
  invalid,
  submit,
}: {
  label: string;
  action: string;
  initial?: string;
  code?: boolean;
  /** Il valore è stato rifiutato: il motivo è in NightAlert. */
  invalid?: boolean;
  submit: (value: string) => Promise<void> | void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await submit(value.trim());
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void send(e)} className="grid gap-2.5">
      <label className="grid gap-1.5 font-semibold">
        {label}
        <span className="field">
          <input
            value={value}
            maxLength={code ? 5 : 14}
            autoComplete="off"
            aria-invalid={invalid}
            aria-describedby={invalid ? "night-alert" : undefined}
            autoCapitalize={code ? "characters" : "words"}
            autoCorrect="off"
            spellCheck={false}
            className={code ? "text-center text-2xl! font-bold tracking-[0.4em] uppercase" : ""}
            onChange={(e) =>
              setValue(code ? e.target.value.toUpperCase().replace(/[^A-Z]/g, "") : e.target.value)
            }
          />
        </span>
      </label>
      <button type="submit" className="btn-main" disabled={busy || !value.trim()}>
        {action}
      </button>
    </form>
  );
}

export function NightPeople({ room, kick }: { room: NightRoom; kick?: (player: number) => void }) {
  const { t } = useI18n();
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-[1.7rem]">{t("night.people")}</h2>
      <ul className="flex flex-wrap gap-2">
        {room.players.map((p) => (
          <li key={p.id} className={cn("pill", kick && p.id !== 0 && "pr-0")}>
            {p.name}
            {kick && p.id !== 0 && (
              <button
                type="button"
                className="grid size-11 place-items-center text-accent"
                aria-label={t("night.kick", { name: p.name })}
                onClick={() => kick(p.id)}
              >
                <X className="size-5" aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Quanto si trascina una carta prima che parta: abbastanza da non giocarla volendo scorrere. */
const THROW = 130;

/** La propria mano: si sceglie una carta e la si gioca col bottone o lanciandola verso l'alto. */
export function NightHand({
  room,
  play,
}: {
  room: NightRoom & { me: NonNullable<NightRoom["me"]> };
  /** Torna false se la carta non è partita. */
  play: (key: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const { hand, left } = room.me;
  const [picked, setPicked] = useState(0);
  const [gone, setGone] = useState(false);
  const [grip, setGrip] = useState<number | null>(null);
  const [lift, setLift] = useState(0);
  const ready = lift < -THROW;
  const card: DuoCard | undefined = hand[picked] ?? hand[0];
  if (!card) return null;

  async function throwCard() {
    if (gone || !card) return;
    setGone(true);
    if (!(await play(card.key))) setGone(false);
    setLift(0);
  }
  function release() {
    if (grip === null) return;
    setGrip(null);
    if (ready) void throwCard();
    else setLift(0);
  }

  return (
    <section>
      <h1 className="text-[2.9rem]">{t("night.handTitle")}</h1>
      <p className="mt-2 mb-4 text-muted-foreground">
        {t(room.plays === 1 ? "night.handHint" : left === 2 ? "night.handHint2" : "night.handLast")}
      </p>
      <div
        className="hand-card"
        data-held={grip !== null}
        data-gone={gone}
        data-ready={ready && grip !== null}
        data-hint={t("night.release")}
        style={{ transform: `translateY(${lift}px) rotate(${lift / -40}deg)` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setGrip(e.clientY);
        }}
        onPointerMove={(e) => grip !== null && setLift(Math.min(0, e.clientY - grip))}
        onPointerUp={release}
        onPointerCancel={() => {
          setGrip(null);
          setLift(0);
        }}
      >
        <Poster
          src={card.image}
          title={card.title}
          alt={t("dubbio.posterOf", { title: card.title })}
        />
      </div>
      <div className="mt-4 text-center" aria-live="polite">
        <h2 className="text-[2.1rem] leading-[0.95] break-words">{card.title}</h2>
        <Facts card={card} />
        {card.overview && <p className="hand-text mt-2 line-clamp-2">{card.overview}</p>}
      </div>
      <div className="mt-4 grid grid-cols-4 gap-3">
        {hand.map((c, i) => (
          <button
            key={c.key}
            type="button"
            className="hand-pick"
            aria-pressed={c === card}
            aria-label={c.title}
            disabled={gone}
            onClick={() => setPicked(i)}
          >
            <Poster src={c.image} title={c.title} />
          </button>
        ))}
      </div>
      <div className="dock mt-3">
        <button type="button" className="btn-main" disabled={gone} onClick={() => void throwCard()}>
          {t("night.play")}
        </button>
      </div>
    </section>
  );
}

/** Fatto il proprio, si guarda la TV; chi invita può non aspettare chi manca. */
export function NightWait({
  title,
  text,
  room,
  skip,
}: {
  title: string;
  text: string;
  room?: NightRoom;
  skip?: () => void;
}) {
  const { t } = useI18n();
  const missing = room?.players.filter((p) => !p.done).map((p) => p.name) ?? [];
  return (
    <section className="text-center">
      <CardPair />
      <h1 className="text-[2.9rem]">{title}</h1>
      <p className="mx-auto mt-3 max-w-[34ch] text-lg">{text}</p>
      {missing.length > 0 && (
        <p className="mt-3 text-muted-foreground" role="status">
          {t("night.missing", { names: missing.join(", ") })}
        </p>
      )}
      {skip && (
        <ConfirmDialog
          title={t("night.skipTitle")}
          text={t("night.skipHint", { names: missing.join(", ") })}
          confirm={t("night.skip")}
          onConfirm={skip}
        >
          <button type="button" className="btn-line mt-6">
            {t("night.skip")}
          </button>
        </ConfirmDialog>
      )}
    </section>
  );
}

export function NightResult({
  room,
  details,
  children,
}: {
  room: NightRoom & { result: NonNullable<NightRoom["result"]> };
  details?: (card: DuoCard) => ReactNode;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { order, tally, win } = room.result;
  const card = win ? room.table[order[0]] : undefined;
  const others = win ? order.slice(1) : order;
  // Il risultato si spiega da solo: prima i «Lo adoro», poi i «Mi va», poi i «Passo».
  const score = (i: number) =>
    (["love", "yes", "pass"] as const)
      .map((vote, n) => ({ vote, count: tally[i][2 - n] }))
      .filter((v) => v.count > 0)
      .map((v) => `${t(`duo.${v.vote}`)}: ${v.count}`)
      .join(", ");
  return (
    <section>
      {card ? (
        <div className="text-center">
          <Poster
            src={card.image}
            title={card.title}
            alt={t("dubbio.posterOf", { title: card.title })}
            className="mx-auto mb-4 w-[min(200px,27dvh)]!"
          />
          <p className="font-display text-[1.9rem] leading-none font-extrabold text-accent">
            {t("night.wins")}
          </p>
          <h1 className="mt-1.5 text-[2.9rem] leading-[0.95] break-words">{card.title}</h1>
          <Facts card={card} />
          <p className="mt-2">{t("night.by", { name: card.by })}</p>
          <p className="text-accent tabular-nums">{score(order[0])}</p>
        </div>
      ) : (
        <div className="text-center">
          <CardPair />
          <h1 className="text-[2.9rem]">{t("night.none")}</h1>
          <p className="mx-auto mt-3 max-w-[32ch] text-muted-foreground">{t("night.noneHint")}</p>
        </div>
      )}
      <div className="mt-6 grid gap-2.5">
        {card && details?.(card)}
        {children}
      </div>
      <h2 className="mt-8 mb-1 text-[1.9rem]">{t(card ? "night.ranking" : "night.onTable")}</h2>
      <ul>
        {others.map((i) => (
          <li key={room.table[i].key} className="media-row">
            <Poster src={room.table[i].image} title={room.table[i].title} />
            <span className="min-w-0">
              <span className="line-clamp-2 leading-tight font-semibold">
                {room.table[i].title}
              </span>
              <span className="block text-[0.9375rem] text-muted-foreground">
                {t("night.by", { name: room.table[i].by })}
              </span>
              <span className="block text-[0.9375rem] text-accent tabular-nums">{score(i)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NightClose({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      title={`${t("night.close")}?`}
      text={t("night.closeHint")}
      confirm={t("night.close")}
      onConfirm={close}
    >
      <button type="button" className="mt-6 min-h-11 w-full font-semibold text-accent">
        {t("night.close")}
      </button>
    </ConfirmDialog>
  );
}
