import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Poster } from "@/components/nerdubbio/Cards";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { useUserStore } from "@/lib/user-store";
import { recommendApi, RECO_RECEIVED_KEY, type RecoReceived } from "@/lib/php/recommend-client";

function paramsFor(key: string): { type: "movie" | "tv"; id: string } {
  const m = /^(movie|tv)-(\d+)$/.exec(key);
  if (m) return { type: m[1] as "movie" | "tv", id: m[2]! };
  return { type: key.startsWith("movie-") ? "movie" : "tv", id: key };
}

export function FriendRecommendationsSection({ from }: { from: string }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { state, addToList } = useUserStore();

  const q = useQuery({
    queryKey: RECO_RECEIVED_KEY,
    queryFn: () => recommendApi.received(),
    staleTime: 1000 * 60,
  });
  const items = (q.data?.received ?? []).filter((r) => !state.media[r.media.key]);
  if (items.length === 0) return null;

  const restore = async (id: string) => {
    try {
      const res = await recommendApi.act(id, "restore");
      qc.setQueryData(RECO_RECEIVED_KEY, res);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const act = async (r: RecoReceived, action: "add" | "dismiss") => {
    if (action === "add") {
      addToList(r.media.key, "plan_to_watch", {
        title: r.media.title,
        type: r.media.type ?? undefined,
        year: r.media.year ?? undefined,
        posterUrl: r.media.posterUrl,
        backdropUrl: null,
      });
      toast.success(t("recommend.added", { title: r.media.title }));
    }
    try {
      const res = await recommendApi.act(r.id, action);
      qc.setQueryData(RECO_RECEIVED_KEY, res);
      if (action === "dismiss") {
        toast(t("recommend.ignored"), {
          action: { label: t("recommend.undo"), onClick: () => void restore(r.id) },
        });
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <section className="mt-9">
      <h2 className="mb-3 text-[1.9rem]">{t("recommend.homeTitle")}</h2>
      <div className="space-y-3">
        {items.map((r) => {
          const name = r.from.display_name || `@${r.from.handle}`;
          return (
            <article key={r.id} className="grid grid-cols-[92px_1fr] gap-4 rounded-2xl bg-surface p-3.5">
              <Link
                to="/media/$type/$id"
                params={paramsFor(r.media.key)}
                state={{ from }}
                aria-hidden="true"
                tabIndex={-1}
              >
                <Poster src={r.media.posterUrl} title={r.media.title} />
              </Link>
              <div className="flex min-w-0 flex-col justify-center">
                <Link to="/media/$type/$id" params={paramsFor(r.media.key)} state={{ from }}>
                  <h3 className="text-[1.6rem] break-words">{r.media.title}</h3>
                </Link>
                <p className="mt-1 text-sm text-muted-foreground">{t("recommend.by", { name })}</p>
                {r.message ? <p className="mt-1 line-clamp-3">«{r.message}»</p> : null}
                <div className="mt-2 flex flex-wrap gap-x-5">
                  <button
                    type="button"
                    onClick={() => act(r, "add")}
                    className="min-h-11 font-bold text-primary"
                  >
                    {t("recommend.add")}
                  </button>
                  <button
                    type="button"
                    onClick={() => act(r, "dismiss")}
                    className="min-h-11 font-semibold text-muted-foreground"
                  >
                    {t("recommend.ignore")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
