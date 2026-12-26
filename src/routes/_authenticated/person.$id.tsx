import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BackButton } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import { localeToBcp47, pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { useReturnPath } from "@/lib/media-nav";
import { tmdbPerson, type PersonCredit } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";

export const Route = createFileRoute("/_authenticated/person/$id")({
  head: () => ({ meta: [{ title: pageTitle("person") }] }),
  component: PersonPage,
});

const LONG_BIO = 320;

function PersonPage() {
  const { t, locale: language } = useI18n();
  const { id } = Route.useParams();
  const from = useReturnPath();
  const personId = Number(id);
  const locale = useTmdbLocale();
  const [expanded, setExpanded] = useState(false);

  const q = useQuery({
    queryKey: ["tmdb", "person", personId, locale],
    queryFn: () => tmdbPerson({ data: { personId, locale } }),
    enabled: Number.isInteger(personId) && personId > 0,
    staleTime: 1000 * 60 * 60,
  });
  const p = q.data?.person;
  // Un numero sbagliato o una persona che non c'è: riprovare non serve.
  const missing = !q.isPending ? p === null : q.fetchStatus === "idle";
  useDocumentTitle(p?.name ?? t("meta.person"));
  const day = (iso: string) =>
    new Date(iso).toLocaleDateString(localeToBcp47(language), {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-16">
      <BackButton fallback="/search" />
      {q.isLoading ? (
        <div className="mt-4 flex gap-4" role="status" aria-label={t("person.loading")}>
          <span className="aspect-2/3 w-28 animate-pulse rounded-xl bg-surface" />
          <span className="h-24 flex-1 animate-pulse rounded-xl bg-surface" />
        </div>
      ) : missing ? (
        <div className="panel" role="alert">
          <p className="font-semibold">{t("person.notFound")}</p>
        </div>
      ) : !p ? (
        <div className="panel" role="alert">
          <p className="font-semibold">{t("person.loadError")}</p>
          <button
            type="button"
            onClick={() => void q.refetch()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("media.retry")}
          </button>
        </div>
      ) : (
        <>
          <header className="mt-3 flex items-end gap-4">
            <Poster src={p.profileUrl} title={p.name} className="w-28! shrink-0" />
            <h1 className="min-w-0 text-[2.9rem] leading-[0.95] break-words">{p.name}</h1>
          </header>
          <p className="mt-3 text-muted-foreground">
            {p.birthday && (
              <span className="block">{t("person.born", { date: day(p.birthday) })}</span>
            )}
            {p.deathday && (
              <span className="block">{t("person.died", { date: day(p.deathday) })}</span>
            )}
            {p.placeOfBirth && <span className="block">{p.placeOfBirth}</span>}
          </p>

          {p.biography && (
            <>
              <p
                className={`mt-5 leading-relaxed whitespace-pre-line ${
                  !expanded && p.biography.length > LONG_BIO ? "line-clamp-6" : ""
                }`}
              >
                {p.biography}
              </p>
              {p.biography.length > LONG_BIO && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((v) => !v)}
                  className="min-h-11 font-semibold text-accent"
                >
                  {t(expanded ? "person.readLess" : "person.readMore")}
                </button>
              )}
            </>
          )}

          {p.credits.length > 6 && (
            <Credits title={t("person.knownFor")} items={p.knownForCredits} from={from} />
          )}
          <Credits title={t("person.filmography")} items={p.credits} from={from} />
          <Credits title={t("person.guest")} items={p.guestCredits} from={from} />
        </>
      )}
    </main>
  );
}

function Credits({ title, items, from }: { title: string; items: PersonCredit[]; from: string }) {
  const { t } = useI18n();
  // TMDB dà i ruoli in inglese: si traducono le note ricorrenti, i nomi dei personaggi restano.
  const role = (c: PersonCredit) =>
    c.role === "cast"
      ? c.character
          .replace(/\s*\(([^)]*)\)/g, (all, note: string) =>
            /voice/i.test(note)
              ? ` (${t("person.voice")})`
              : /uncredited|archive/i.test(note)
                ? ""
                : all,
          )
          .replace(/^Narrator\b/i, t("person.narrator"))
      : null;
  if (!items.length) return null;
  return (
    <section className="mt-9">
      <h2 className="mb-3 text-[1.9rem]">{title}</h2>
      <div className="grid grid-cols-3 gap-x-3 gap-y-5">
        {items.map((c) => (
          <Link
            key={`${c.type}-${c.id}`}
            to="/media/$type/$id"
            params={{ type: c.type, id: String(c.id) }}
            state={{ from }}
          >
            <Poster src={c.posterUrl} title={c.title} />
            <span className="mt-1.5 line-clamp-2 text-[0.9375rem] leading-tight font-semibold">
              {c.title}
            </span>
            <span className="line-clamp-2 text-sm leading-tight text-muted-foreground">
              {[c.year || null, role(c)].filter(Boolean).join(", ")}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
