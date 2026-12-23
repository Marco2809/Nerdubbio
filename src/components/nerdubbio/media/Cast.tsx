import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";
import { tmdbPerson, type CastMember } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";

export function Cast({
  cast,
  loading,
  from,
}: {
  cast: CastMember[];
  loading: boolean;
  from: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const locale = useTmdbLocale();

  const prefetch = (personId: number) =>
    void queryClient.prefetchQuery({
      queryKey: ["tmdb", "person", personId, locale],
      queryFn: () => tmdbPerson({ data: { personId, locale } }),
      staleTime: 1000 * 60 * 60,
    });

  if (!loading && !cast.length) return null;
  return (
    <section className="mt-9">
      <h2 className="mb-3 text-[1.9rem]">{t("media.cast")}</h2>
      <div className="pills gap-3" aria-busy={loading}>
        {loading
          ? [0, 1, 2, 3].map((n) => (
              <span
                key={n}
                className="aspect-2/3 w-24 shrink-0 animate-pulse rounded-xl bg-surface"
              />
            ))
          : cast.map((c) => (
              <Link
                key={c.id}
                to="/person/$id"
                params={{ id: String(c.id) }}
                state={{ from }}
                className="w-24 shrink-0"
                onMouseEnter={() => prefetch(c.id)}
                onFocus={() => prefetch(c.id)}
                onTouchStart={() => prefetch(c.id)}
              >
                <span className="grid aspect-2/3 w-full place-items-center overflow-hidden rounded-xl bg-surface-2 font-display text-4xl font-extrabold text-muted-foreground">
                  {c.profileUrl ? (
                    <img
                      src={c.profileUrl}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover object-top"
                    />
                  ) : (
                    c.name.charAt(0)
                  )}
                </span>
                <span className="mt-1.5 line-clamp-2 text-[0.9375rem] leading-tight font-semibold">
                  {c.name}
                </span>
                {c.character && (
                  <span className="line-clamp-2 text-sm leading-tight text-muted-foreground">
                    {c.character}
                  </span>
                )}
              </Link>
            ))}
      </div>
    </section>
  );
}
