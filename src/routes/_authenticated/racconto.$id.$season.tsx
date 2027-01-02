import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Clapperboard, Loader2 } from "lucide-react";
import { Cover } from "@/components/nerdubbio/Cover";
import { seasonMusic, TrailerReel } from "@/components/nerdubbio/recap/TrailerReel";
import { pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { useSmartBack } from "@/lib/media-nav";
import { storyQuery, type RecapStory } from "@/lib/php/recap-client";
import { tmdbCredits, tmdbDetail, type CastMember } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";

export const Route = createFileRoute("/_authenticated/racconto/$id/$season")({
  head: () => ({ meta: [{ title: pageTitle("media") }] }),
  component: StoryPage,
});

const HOUR = 1000 * 60 * 60;
const PARTS = ["story", "who", "remember"] as const;

/** Nei testi l'unica formattazione è **grassetto**: niente HTML da interpretare. */
function Rich({ text }: { text: string }) {
  return text.split("**").map((s, i) => (i % 2 ? <b key={i}>{s}</b> : s));
}

function StoryPage() {
  const { t, locale: language } = useI18n();
  const { id, season } = Route.useParams();
  const tmdbId = Number(id);
  const number = Number(season);
  const valid = [tmdbId, number].every((n) => Number.isInteger(n) && n > 0);
  const locale = useTmdbLocale();
  const goBack = useSmartBack(`/media/tv/${id}`);
  const [part, setPart] = useState<(typeof PARTS)[number]>("story");
  const [trailerOpen, setTrailerOpen] = useState(false);

  const story = useQuery({ ...storyQuery(tmdbId, number, language), enabled: valid });
  // Stesse letture della scheda della serie: arrivando da lì sono già pronte.
  const show = useQuery({
    queryKey: ["tmdb", "detail", "tv", tmdbId, locale],
    queryFn: () => tmdbDetail({ data: { type: "tv", tmdbId, locale } }),
    enabled: valid,
    staleTime: HOUR,
  });
  const credits = useQuery({
    queryKey: ["tmdb", "credits", "tv", tmdbId, locale],
    queryFn: () => tmdbCredits({ data: { type: "tv", tmdbId, locale } }),
    enabled: valid,
    staleTime: HOUR,
  });
  const item = show.data?.item;
  const data = story.data;
  useDocumentTitle(
    item ? `${item.title}, ${t("recap.season", { n: number })}` : t("recap.storyTitle"),
  );

  return (
    <main className="mx-auto min-h-screen max-w-2xl pb-16">
      <Cover src={item?.backdropUrl} onBack={goBack} position="center 25%" />
      <div className="relative px-4">
        <h1 className="-mt-10 text-[2.75rem] leading-[0.95] break-words">
          {item?.title ?? t("recap.storyTitle")}
        </h1>
        <p className="facts mt-2">
          <span>{t("recap.season", { n: number })}</span>
          {data && <span>{t("recap.storySpoiler")}</span>}
        </p>

        {story.isLoading && (
          <p className="mt-6 flex items-center gap-2 text-muted-foreground" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden /> {t("common.loading")}
          </p>
        )}
        {story.isError && (
          <div className="panel" role="alert">
            <p className="font-semibold">{t("recap.error")}</p>
            <button
              type="button"
              onClick={() => void story.refetch()}
              className="min-h-11 font-semibold text-accent"
            >
              {t("media.retry")}
            </button>
          </div>
        )}
        {(!valid || data === null) && (
          <div className="panel">
            <p className="font-semibold">{t("recap.storyMissing")}</p>
            <Link
              to="/media/$type/$id"
              params={{ type: "tv", id }}
              className="inline-flex min-h-11 items-center font-semibold text-accent"
            >
              {t("recap.storyBack")}
            </Link>
          </div>
        )}

        {data && (
          <>
            {data.trailer && (
              <button type="button" onClick={() => setTrailerOpen(true)} className="btn-main mt-5">
                <Clapperboard aria-hidden /> {t("recap.trailerOpen")}
              </button>
            )}
            {data.trailer && trailerOpen && (
              <TrailerReel
                script={data.trailer}
                music={seasonMusic(tmdbId, number)}
                heading={[item?.title ?? t("recap.storyTitle"), t("recap.season", { n: number })]}
                intro={t("recap.trailerIntro")}
                openLabel={t("recap.trailerOpen")}
                onClose={() => setTrailerOpen(false)}
              />
            )}
            <div className="segments mt-5">
              {PARTS.map((p) => (
                <button key={p} type="button" aria-pressed={part === p} onClick={() => setPart(p)}>
                  {t(`recap.${p}`)}
                </button>
              ))}
            </div>
            {part === "story" && <Story data={data} />}
            {part === "who" && <Who data={data} cast={credits.data?.cast ?? []} />}
            {part === "remember" && (
              <ul className="mt-4">
                {data.ricorda.map((r) => (
                  <li key={r.titolo} className="border-b border-border py-4 last:border-0">
                    <h2 className="text-[1.6rem]">{r.titolo}</h2>
                    <p className="mt-1 leading-relaxed">{r.testo}</p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-8 text-sm text-muted-foreground">
              {t("recap.storySource")}{" "}
              <a
                href={data.fonte.url}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-accent underline underline-offset-4"
              >
                {data.fonte.nome}
              </a>
              {data.fontePrima && (
                <>
                  {" + "}
                  <a
                    href={data.fontePrima.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-accent underline underline-offset-4"
                  >
                    {data.fontePrima.nome}
                  </a>
                </>
              )}
              , CC BY-SA 4.0.
            </p>
          </>
        )}
      </div>
    </main>
  );
}

function Story({ data }: { data: RecapStory }) {
  const { t } = useI18n();
  return (
    <article className="text-[1.0625rem] leading-relaxed">
      <p className="mt-6 text-[1.15rem] font-semibold">{data.breve}</p>
      {data.capitoli.map((c) => (
        <section key={c.titolo} className="mt-8">
          <h2 className="text-[2.1rem]">{c.titolo}</h2>
          <p className="text-base text-muted-foreground">{c.episodi}</p>
          {c.testo.map((p) => (
            <p key={p} className="mt-3">
              <Rich text={p} />
            </p>
          ))}
        </section>
      ))}
      <section className="mt-8 rounded-2xl bg-surface p-4 pb-5">
        <h2 className="text-[2.1rem] text-primary">{t("recap.storyEnding")}</h2>
        {data.finale.map((p) => (
          <p key={p} className="mt-3">
            <Rich text={p} />
          </p>
        ))}
      </section>
    </article>
  );
}

function Who({ data, cast }: { data: RecapStory; cast: CastMember[] }) {
  return (
    <ul className="mt-4">
      {data.chi.map((c) => {
        const photo = photoOf(c.personaggio ?? c.nome, cast);
        return (
          <li
            key={c.nome}
            className="grid grid-cols-[72px_1fr] gap-3.5 border-b border-border py-4 last:border-0"
          >
            {photo ? (
              <img
                src={photo}
                alt=""
                loading="lazy"
                className="aspect-3/4 w-full rounded-xl object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="grid aspect-3/4 w-full place-items-center rounded-xl bg-surface-2 font-display text-3xl font-extrabold text-accent"
              >
                {c.nome[0]}
              </span>
            )}
            <div>
              <h2 className="text-[1.6rem]">{c.nome}</h2>
              <p className="mt-1">{c.chi}</p>
              <p className="mt-1 font-semibold text-accent">{c.fine}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Foto di chi interpreta il personaggio: TMDB scrive i ruoli in modi diversi, conta la parola intera. */
function photoOf(name: string, cast: CastMember[]): string | null {
  const plain = (s: string) =>
    ` ${s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()} `;
  const wanted = plain(name);
  // Nei cartoni la foto sarebbe quella di chi doppia: meglio l'iniziale del personaggio.
  return (
    cast.filter(
      (c) => c.profileUrl && !/\(voice\)/i.test(c.character) && plain(c.character).includes(wanted),
    )[0]?.profileUrl ?? null
  );
}
