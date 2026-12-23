import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n, localeToBcp47 } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { itaApi, type ItaLang, type ItaState } from "@/lib/php/ita-client";
import { arrivingText } from "@/lib/ita-format";
import "./tonight.css";

const SEASON_STATE: Record<string, string> = {
  si: "ita.inItalian",
  in_corso: "ita.partly",
  no: "ita.notItalian",
};


/**
 * L'edizione italiana del titolo: è uscito in italiano, stagione per stagione,
 * doppiato o solo sottotitoli. I testi vengono da Wikipedia italiana e restano
 * in italiano; «Doppiato / Solo sub» lo può indicare l'utente, vale solo per lui.
 */
export function ItaSection({ type, tmdbId }: { type: "movie" | "tv"; tmdbId: number }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const key = `${type}-${tmdbId}`;
  const q = useQuery({ queryKey: ["ita", "get", key], queryFn: () => itaApi.get(key), staleTime: 1000 * 60 * 30 });

  const setLang = useMutation({
    mutationFn: (lang: ItaLang | null) => itaApi.setLang(key, lang),
    onSuccess: (r) => {
      queryClient.setQueryData(["ita", "get", key], (old: Awaited<ReturnType<typeof itaApi.get>> | undefined) => (old ? { ...old, lang: r.lang } : old));
      void queryClient.invalidateQueries({ queryKey: ["ita", "map"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("ita.loadError")),
  });

  if (q.isLoading || q.error || !q.data) return null;
  const { ita, lang, arriving } = q.data;
  if (!ita && !arriving) return null;
  const bcp47 = localeToBcp47(locale);
  if (!ita) {
    return (
      <section className="mt-9">
        <h2 className="text-[1.9rem]">{t("ita.arriving.title")}</h2>
        <p className="mt-2">{arrivingText(arriving!, t, bcp47)}</p>
      </section>
    );
  }

  const state: ItaState = lang && ita.stato === "ignoto" ? "completa" : ita.stato;
  const seasons = ita.seasons.filter((s) => s.episodes > 0);
  const showSeasons = seasons.length > 1 && seasons.some((s) => s.ita !== "?");
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y!, m! - 1, d!).toLocaleDateString(bcp47, { day: "numeric", month: "long", year: "numeric" });
  };

  return (
    <section className="mt-9">
      <h2 className="text-[1.9rem]">{t(`ita.state.${state}`)}</h2>
      {arriving && (
        <p className="mt-2 font-semibold">
          {t("ita.arriving.title")}: {arrivingText(arriving, t, bcp47)}
          {!arriving.italy && (
            <span className="block font-normal text-muted-foreground">
              {t("ita.arriving.originalOnly")}
            </span>
          )}
        </p>
      )}
      <p className="mt-2 leading-relaxed">{ita.text}</p>
      {ita.next && (
        <p className="mt-1 text-muted-foreground">
          {ita.next.text || t("ita.next")}: {fmt(ita.next.date)}
        </p>
      )}

      {showSeasons && (
        <details className="mt-1">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">
            {t("ita.bySeason")}
          </summary>
          <ul className="divide-y divide-border">
            {seasons.map((s) => (
              <li key={s.n} className="py-2.5">
                <span className="flex flex-wrap justify-between gap-x-4">
                  <b>{t("ita.season", { n: s.n })}</b>
                  <span className={s.ita === "si" ? "text-neon" : "text-muted-foreground"}>
                    {t(SEASON_STATE[s.ita] ?? "ita.unknown")}
                  </span>
                </span>
                <span className="block text-muted-foreground">
                  {s.aired < s.episodes
                    ? t("ita.episodesAired", { aired: s.aired, total: s.episodes })
                    : t("ita.episodes", { total: s.episodes })}
                </span>
                {s.note && <span className="block text-muted-foreground">{s.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={t("ita.yourChoice")}>
        <span className="mr-1 text-muted-foreground">{t("ita.yourChoice")}</span>
        {(["dub", "sub"] as const).map((l) => (
          <button
            key={l}
            type="button"
            className="pill"
            disabled={setLang.isPending}
            aria-pressed={lang === l}
            onClick={() => setLang.mutate(lang === l ? null : l)}
          >
            {t(l === "dub" ? "ita.langDub" : "ita.langSub")}
          </button>
        ))}
      </div>

      <p className="mt-3 text-[0.9375rem] text-muted-foreground">
        {t("ita.source")}:{" "}
        {ita.source ? (
          <a href={ita.source} target="_blank" rel="noreferrer" className="underline">
            Wikipedia
          </a>
        ) : (
          "TMDB"
        )}
        , {t("ita.updated", { date: fmt(ita.read_at.slice(0, 10)) })}
      </p>
    </section>
  );
}
