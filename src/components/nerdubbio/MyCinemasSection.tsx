import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { Poster } from "@/components/nerdubbio/Cards";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShowMore } from "@/components/nerdubbio/ShowMore";
import type { ReleasePreviewItem } from "@/components/nerdubbio/ReleasePreviewDialog";
import { useI18n, localeToBcp47 } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { tmdbMatchCinemaTitles, type TmdbItem } from "@/lib/tmdb/tmdb.functions";
import { cinemaApi, type MyCinemasResult } from "@/lib/php/cinema-client";

const MINE_KEY = ["cinema", "mine"] as const;

function isoToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * La programmazione dei cinema dell'utente con l'abbinamento a TMDB. Le query
 * hanno le stesse chiavi ovunque, quindi la sezione e l'elenco delle uscite
 * condividono la cache (una sola lettura).
 */
export function useMyCinemaFilms() {
  const { locale } = useI18n();
  const mine = useQuery({
    queryKey: MINE_KEY,
    queryFn: () => cinemaApi.mine(),
    staleTime: 1000 * 60 * 30,
  });
  const days = useMemo(() => mine.data?.days ?? [], [mine.data]);
  const titles = useMemo(
    () => Array.from(new Set(days.flatMap((d) => d.films.map((f) => f.title)))).slice(0, 80),
    [days],
  );
  const tmdbLocale = localeToBcp47(locale);
  const matches = useQuery({
    queryKey: ["tmdb", "cinema-titles", titles, tmdbLocale],
    queryFn: () => tmdbMatchCinemaTitles({ data: { titles, locale: tmdbLocale } }),
    enabled: titles.length > 0,
    staleTime: 1000 * 60 * 60 * 6,
  });
  const matchOf = useMemo(() => {
    const m = new Map<string, TmdbItem>();
    for (const r of matches.data?.results ?? []) if (r.match) m.set(r.title, r.match);
    return m;
  }, [matches.data]);
  return { mine, days, matchOf };
}

/**
 * I miei cinema: fino a 6 sale scelte dall'utente, orari giorno per giorno e
 * film per film, un cinema per riga per confrontarli. Toccando il film si apre
 * la scheda dell'uscita (trailer, «Da vedere»).
 */
export function MyCinemasSection({ onOpen }: { onOpen: (item: ReleasePreviewItem) => void }) {
  const { t, locale } = useI18n();
  const [picking, setPicking] = useState(false);
  const [day, setDay] = useState<string | null>(null);

  const { mine, days, matchOf } = useMyCinemaFilms();
  const data = mine.data;
  const current = days.find((d) => d.day === day) ?? days[0];
  const tmdbLocale = localeToBcp47(locale);

  const dayLabel = (iso: string) => {
    const today = isoToday();
    if (iso === today) return t("calendar.today");
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (
      iso ===
      `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`
    ) {
      return t("calendar.tomorrow");
    }
    const [y, mo, d] = iso.split("-").map(Number);
    return new Date(y!, mo! - 1, d!).toLocaleDateString(tmdbLocale, {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  };

  const hasCinemas = (data?.cinemas.length ?? 0) > 0;
  const isToday = current?.day === isoToday();
  const now = nowHHMM();

  return (
    <section className="mb-9">
      <div className="mb-1 flex min-h-11 items-center justify-between gap-2">
        <h2 className="text-[1.9rem]">{t("cinemas.title")}</h2>
        {hasCinemas && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="min-h-11 font-semibold text-accent"
          >
            {t("cinemas.edit")}
          </button>
        )}
      </div>

      {mine.isLoading && (
        <p role="status" className="text-muted-foreground">
          {t("common.loading")}
        </p>
      )}
      {mine.error && (
        <p role="alert" className="text-destructive">
          {t("cinemas.loadError")}
        </p>
      )}

      {data && !hasCinemas && (
        <>
          <p className="mb-4 text-muted-foreground">{t("cinemas.empty", { max: data.max })}</p>
          <button type="button" onClick={() => setPicking(true)} className="btn-line">
            {t("cinemas.choose")}
          </button>
        </>
      )}

      {data && hasCinemas && days.length === 0 && (
        <p className="text-muted-foreground">{t("cinemas.noShows")}</p>
      )}

      {current && (
        <>
          <div className="pills">
            {days.map((d) => (
              <button
                key={d.day}
                type="button"
                className="pill first-letter:uppercase"
                aria-pressed={d.day === current.day}
                onClick={() => setDay(d.day)}
              >
                {dayLabel(d.day)}
              </button>
            ))}
          </div>

          <ShowMore
            key={current.day}
            items={current.films}
            initial={5}
            render={(f) => {
              const m = matchOf.get(f.title);
              const open = () =>
                onOpen({
                  type: "movie",
                  tmdbId: m!.tmdb_id,
                  title: m!.title,
                  posterUrl: m!.posterUrl,
                  year: m!.year,
                  when: `${dayLabel(current.day)}: ${f.cinemas.map((c) => c.name).join(", ")}`,
                  overview: m!.overview || undefined,
                });
              return (
                // Tutta la scheda del film si tocca: il pulsante del titolo la copre.
                <article
                  key={f.title}
                  className="relative grid grid-cols-[72px_1fr] items-start gap-x-3.5 py-3"
                >
                  <Poster src={m?.posterUrl} title={f.title} />
                  <div className="min-w-0">
                    <h3 className="font-body text-[1.0625rem] leading-tight">
                      {m ? (
                        <button
                          type="button"
                          onClick={open}
                          className="flex w-full items-start justify-between gap-2 text-left after:absolute after:inset-0"
                        >
                          {f.title}
                          <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
                        </button>
                      ) : (
                        f.title
                      )}
                    </h3>
                    {f.cinemas.map((c) => (
                      <div key={c.id} className="mt-2">
                        <p className="flex items-baseline justify-between gap-2 text-sm text-muted-foreground">
                          <span className="min-w-0">
                            {[c.name, c.hall].filter(Boolean).join(", ")}
                          </span>
                          {c.price && <span className="shrink-0 tabular-nums">{c.price}</span>}
                        </p>
                        <p className="flex flex-wrap gap-x-4 gap-y-1 text-lg font-bold tabular-nums">
                          {c.times.map((time) => (
                            <span
                              key={time}
                              className={
                                isToday && time < now
                                  ? "text-muted-foreground line-through"
                                  : "text-primary"
                              }
                            >
                              {time}
                            </span>
                          ))}
                        </p>
                      </div>
                    ))}
                  </div>
                </article>
              );
            }}
          />
        </>
      )}

      <CinemaPicker open={picking} onClose={() => setPicking(false)} data={data} />
    </section>
  );
}

function CinemaPicker({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data?: MyCinemasResult;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [city, setCity] = useState("");
  const [filter, setFilter] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);

  // La città parte da quella dell'ultimo cinema scelto.
  const lastCity = data?.cinemas[data.cinemas.length - 1]?.city ?? "";
  useEffect(() => {
    if (open && !city && lastCity) setCity(lastCity);
  }, [open, city, lastCity]);

  const cities = useQuery({
    queryKey: ["cinema", "cities"],
    queryFn: () => cinemaApi.cities(),
    enabled: open,
    staleTime: 1000 * 60 * 60 * 24,
  });
  const list = useQuery({
    queryKey: ["cinema", "list", city],
    queryFn: () => cinemaApi.list(city),
    enabled: open && !!city,
    staleTime: 1000 * 60 * 60 * 24,
  });

  const toggle = useMutation({
    mutationFn: (id: string) => cinemaApi.toggle(city, id),
    onMutate: (id) => setPendingId(id),
    onSuccess: (result) => queryClient.setQueryData(MINE_KEY, result),
    onError: (e) => toast.error(e instanceof Error ? e.message : t("cinemas.loadError")),
    onSettled: () => setPendingId(null),
  });

  const chosen = new Set((data?.cinemas ?? []).map((c) => c.id));
  const max = data?.max ?? 6;
  const q = filter.trim().toLowerCase();
  const options = (list.data?.cinemas ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
  const elsewhere = (data?.cinemas ?? []).filter((c) => c.city !== city);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-md flex-col">
        <DialogHeader>
          <DialogTitle>{t("cinemas.title")}</DialogTitle>
          <DialogDescription>{t("cinemas.count", { n: chosen.size, max })}</DialogDescription>
        </DialogHeader>

        <label className="text-xs font-bold text-muted-foreground" htmlFor="cinema-city">
          {t("cinemas.city")}
        </label>
        <select
          id="cinema-city"
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setFilter("");
          }}
          className="min-h-12 w-full rounded-xl bg-surface-2 px-3.5"
        >
          <option value="">
            {cities.isLoading ? t("cinemas.loading") : t("cinemas.cityPlaceholder")}
          </option>
          {(cities.data?.cities ?? []).map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>

        {elsewhere.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("cinemas.alsoChosen")}: {elsewhere.map((c) => c.name).join(", ")}
          </p>
        )}

        {city && (
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("cinemas.search")}
            aria-label={t("cinemas.search")}
            className="min-h-12 w-full rounded-xl bg-surface-2 px-3.5"
          />
        )}

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {list.isLoading && (
            <p className="py-4 text-center text-xs text-muted-foreground">{t("cinemas.loading")}</p>
          )}
          {list.data && options.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {t("cinemas.noCinemasInCity")}
            </p>
          )}
          <ul className="space-y-1">
            {options.map((c) => {
              const on = chosen.has(c.id);
              const pending = pendingId === c.id;
              const full = !on && chosen.size >= max;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    disabled={toggle.isPending || full}
                    onClick={() => toggle.mutate(c.id)}
                    aria-pressed={on}
                    className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left disabled:opacity-50 ${
                      on ? "font-bold" : ""
                    }`}
                  >
                    <span
                      className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${on ? "border-neon bg-neon text-background" : "border-input"}`}
                    >
                      {pending ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : on ? (
                        <Check className="h-3 w-3" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    {pending && !on && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("cinemas.reading")}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <button type="button" onClick={onClose} className="btn-main">
          {t("cinemas.done")}
        </button>
      </DialogContent>
    </Dialog>
  );
}
