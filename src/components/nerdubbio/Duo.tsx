import { useState, type ReactNode } from "react";
import { Check, Heart, LoaderCircle, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { DuoCard, DuoFilter } from "@/lib/recommendation/duo";
import { CardPair, Poster } from "./Cards";
import { uniqueServices } from "@/lib/platforms";
import "./tonight.css";

const MOODS: DuoFilter["mood"][] = ["any", "laugh", "mystery", "action", "cry", "scare"];
const votes = ["pass", "yes", "love"];
const hint = "text-muted-foreground";
const legend = "mb-2.5 font-display text-[1.7rem] font-extrabold leading-none";
const alert = "rounded-2xl bg-foreground p-4 font-semibold text-background";

type HostProps = {
  load: (filter: DuoFilter) => Promise<DuoCard[]>;
  submit: (cards: DuoCard[], votes: number[]) => Promise<void>;
  platforms?: ReactNode;
  demo?: boolean;
};

export function DuoHost({ load, submit, platforms, demo }: HostProps) {
  const { t } = useI18n();
  const [cards, setCards] = useState<DuoCard[]>([]);
  const [last, setLast] = useState<DuoFilter>();

  if (cards.length)
    return (
      <DuoBallot
        cards={cards}
        onBack={() => setCards([])}
        submit={(choices) => submit(cards, choices)}
        label={t(demo ? "duo.hide" : "duo.create")}
      />
    );
  return (
    <DuoFilters
      intro={t(demo ? "duo.demoIntro" : "duo.intro")}
      platforms={platforms}
      initial={last}
      start={async (filter) => {
        setLast(filter);
        const pool = await load(filter);
        if (!pool.length) return t("duo.empty");
        setCards(pool);
        window.scrollTo(0, 0);
      }}
    />
  );
}

/** Genere, atmosfera e durata. `start` torna un messaggio se con questi filtri non si può giocare. */
export function DuoFilters({
  intro,
  start,
  platforms,
  label,
  initial = { mode: "movie", minutes: 0, mood: "any" },
  disabled,
}: {
  intro?: string;
  start: (filter: DuoFilter) => Promise<string | void>;
  platforms?: ReactNode;
  label?: string;
  initial?: DuoFilter;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function prepare() {
    setBusy(true);
    setError("");
    try {
      setError((await start(filter)) ?? "");
    } catch {
      setError(t("duo.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {intro && <p className={hint}>{intro}</p>}
      <fieldset disabled={busy} className="segments">
        {(["movie", "tv"] as const).map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={mode === filter.mode}
            onClick={() => setFilter({ ...filter, mode, minutes: 0 })}
          >
            {t(mode === "movie" ? "home.movieShort" : "home.seriesShort")}
          </button>
        ))}
      </fieldset>
      <fieldset disabled={busy} className="grid grid-cols-2 gap-2">
        <legend className={legend}>{t("duo.mood")}</legend>
        {MOODS.map((mood) => (
          <button
            type="button"
            key={mood}
            className="duo-choice"
            aria-pressed={mood === filter.mood}
            onClick={() => setFilter({ ...filter, mood })}
          >
            {t("duo." + mood)}
          </button>
        ))}
      </fieldset>
      <fieldset disabled={busy} className="grid grid-cols-4 gap-2">
        <legend className={legend}>
          {t(filter.mode === "movie" ? "duo.limit" : "duo.episode")}
        </legend>
        {(filter.mode === "movie" ? [90, 120, 180, 0] : [30, 45, 60, 0]).map((minutes) => (
          <button
            type="button"
            key={minutes}
            className="duo-choice"
            aria-pressed={filter.minutes === minutes}
            onClick={() => setFilter({ ...filter, minutes })}
          >
            {minutes ? minutes + "′" : t("duo.none")}
          </button>
        ))}
      </fieldset>
      {platforms}
      {error && (
        <p role="alert" className={alert}>
          {error}
        </p>
      )}
      <div className="dock">
        <button type="button" className="btn-main" disabled={busy || disabled} onClick={prepare}>
          {busy ? (
            <>
              <LoaderCircle className="animate-spin" aria-hidden />
              {t("dubbio.collectingPool")}
            </>
          ) : (
            (label ?? t("duo.start"))
          )}
        </button>
      </div>
    </div>
  );
}

export function Facts({ card }: { card: DuoCard }) {
  const { t } = useI18n();
  const tv = card.key.startsWith("tv-");
  const facts = [
    card.year
      ? t(tv ? "dubbio.seriesOf" : "dubbio.movieOf", { year: card.year })
      : t(tv ? "home.seriesShort" : "home.movieShort"),
    card.minutes ? `${card.minutes} min${tv ? t("duo.perEpisode") : ""}` : null,
    ...uniqueServices(card.services).slice(0, 2),
  ].filter(Boolean);
  return (
    <p className="mt-2 flex flex-wrap justify-center gap-x-4 text-muted-foreground">
      {facts.map((f) => (
        <span key={f}>{f}</span>
      ))}
    </p>
  );
}

function Overview({ text }: { text: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 110;
  if (!text) return null;
  return (
    <div className="mt-2">
      <p>{long && !expanded ? text.slice(0, 110).replace(/\s+\S*$/, "") + "…" : text}</p>
      {long && (
        <button
          className="min-h-11 font-semibold text-accent"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "person.readLess" : "person.readMore")}
        </button>
      )}
    </div>
  );
}

/** Una carta da votare: locandina, titolo, fatti e trama breve. */
export function DuoTitle({ card }: { card: DuoCard }) {
  const { t } = useI18n();
  return (
    <article className="text-center">
      <Poster
        src={card.image}
        title={card.title}
        alt={t("dubbio.posterOf", { title: card.title })}
        className="mx-auto w-[min(200px,27dvh)]!"
      />
      <h2 className="mt-4 text-[2.4rem] leading-[0.95] break-words">{card.title}</h2>
      <Facts card={card} />
      <Overview text={card.overview} />
    </article>
  );
}

export function DuoBallot({
  cards,
  submit,
  label,
  onBack,
  rule,
  note,
}: {
  cards: DuoCard[];
  submit: (choices: number[]) => Promise<void>;
  label: string;
  onBack?: () => void;
  /** Come si vince e chi vede i voti, quando non si gioca in due. */
  rule?: string;
  note?: string;
}) {
  const { t } = useI18n();
  const [choices, setChoices] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const index = choices.length;
  const card = cards[index];

  function move(next: number[]) {
    setChoices(next);
    setError(false);
    window.scrollTo(0, 0);
  }
  async function send() {
    setBusy(true);
    setError(false);
    try {
      await submit(choices);
      window.scrollTo(0, 0);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex min-h-11 items-center justify-between gap-3">
        {index > 0 || onBack ? (
          <button
            type="button"
            className="min-h-11 font-semibold text-accent"
            disabled={busy}
            onClick={() => (index ? move(choices.slice(0, -1)) : onBack?.())}
          >
            {t(index ? "duo.prevCard" : "duo.filters")}
          </button>
        ) : (
          <span />
        )}
        {card && (
          <span className={hint} aria-live="polite">
            {t("duo.cardOf", { n: index + 1, total: cards.length })}
            <span className="sr-only">: {card.title}</span>
          </span>
        )}
      </div>
      {card ? (
        <>
          <DuoTitle key={card.key} card={card} />
          <div className="dock grid grid-cols-2 gap-2.5">
            <button type="button" className="btn-line" onClick={() => move([...choices, 0])}>
              <X aria-hidden /> {t("duo.pass")}
            </button>
            <button type="button" className="btn-main" onClick={() => move([...choices, 1])}>
              <Check aria-hidden /> {t("duo.yes")}
            </button>
            <button
              type="button"
              className="col-span-2 flex min-h-11 items-center justify-center gap-2 font-semibold text-accent"
              onClick={() => move([...choices, 2])}
            >
              <Heart className="size-5 fill-current" aria-hidden /> {t("duo.love")}
            </button>
          </div>
          {index === 0 && <p className={hint + " text-center text-sm"}>{rule ?? t("duo.rule")}</p>}
        </>
      ) : (
        <>
          <h2
            ref={(h) => h?.focus({ preventScroll: true })}
            tabIndex={-1}
            className="text-[2.4rem] outline-none"
          >
            {t("duo.review")}
          </h2>
          <p className={hint}>{note ?? t("duo.private")}</p>
          {cards.map((c, i) => (
            <button
              type="button"
              disabled={busy}
              key={c.key}
              className="answer"
              onClick={() => {
                const next = [...choices];
                next[i] = (next[i] + 1) % 3;
                move(next);
              }}
            >
              <span>{c.title}</span>
              <span
                className={
                  "shrink-0 " + ["text-muted-foreground", "text-neon", "text-primary"][choices[i]]
                }
              >
                {t("duo." + votes[choices[i]])}
              </span>
            </button>
          ))}
          {error && (
            <p role="alert" className={alert}>
              {t("duo.error")}
            </p>
          )}
          {onBack && !choices.some(Boolean) ? (
            <>
              <p className={hint}>{t("duo.atLeast")}</p>
              <button type="button" className="btn-main" onClick={onBack}>
                {t("duo.filters")}
              </button>
            </>
          ) : (
            <div className="dock">
              <button disabled={busy} className="btn-main" onClick={send}>
                {busy ? t("common.loading") : label}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function DuoResult({
  cards,
  matches,
  details,
}: {
  cards: DuoCard[];
  matches: number[];
  details?: (card: DuoCard) => ReactNode;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(matches[0]);
  const card = cards[chosen];
  if (!card)
    return (
      <div className="text-center">
        <CardPair />
        <h1 className="text-[2.9rem]">{t("duo.noMatch")}</h1>
        <p className={hint + " mx-auto mt-3 max-w-[32ch]"}>{t("duo.again")}</p>
      </div>
    );
  const others = matches.filter((i) => i !== chosen);
  return (
    <div>
      <div className="text-center" aria-live="polite">
        <span className="card-pair" aria-hidden="true">
          <Poster src={card.image} title={card.title} />
          <Poster src={card.image} title={card.title} />
        </span>
        <p className="font-display text-[1.9rem] leading-none font-extrabold text-accent">
          {t("duo.match")}
        </p>
        <h1 className="mt-1.5 text-[2.9rem] leading-[0.95] break-words">{card.title}</h1>
        <Facts card={card} />
        <p className="mt-2">{t("duo.matchHint")}</p>
      </div>
      <div className="mt-5">{details?.(card)}</div>
      {others.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-1 text-[1.9rem]">{t("duo.alternative")}</h2>
          {others.map((i) => (
            <button
              key={cards[i].key}
              type="button"
              onClick={() => {
                setChosen(i);
                window.scrollTo(0, 0);
              }}
              className="grid w-full grid-cols-[58px_1fr] items-center gap-3.5 py-2.5 text-left"
            >
              <Poster src={cards[i].image} title={cards[i].title} className="rounded-lg" />
              <span>
                <span className="block text-[1.0625rem] font-bold leading-tight">
                  {cards[i].title}
                </span>
                <span className="text-sm text-muted-foreground">
                  {[
                    cards[i].minutes && `${cards[i].minutes} min`,
                    ...uniqueServices(cards[i].services).slice(0, 2),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
