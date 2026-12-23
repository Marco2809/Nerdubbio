import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import { groupVoteKey, nerdacoloApi, voteLeader, type GroupVote } from "@/lib/php/nerdacolo-client";
import { useI18n, pageTitle } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { Check, Share2, X } from "lucide-react";

export const Route = createFileRoute("/_authenticated/voto/$id")({
  head: () => ({ meta: [{ title: pageTitle("gruppo") }] }),
  component: GroupVotePage,
});

function GroupVotePage() {
  const { id } = Route.useParams();
  const { t } = useI18n();
  const qc = useQueryClient();

  // Aggiornamento in diretta: ogni 4s finché la votazione è aperta.
  const q = useQuery({
    queryKey: groupVoteKey(id),
    queryFn: () => nerdacoloApi.getVote(id),
    refetchInterval: (query) => (query.state.data?.expired ? false : 4000),
    staleTime: 0,
  });

  const cast = useMutation({
    mutationFn: ({ key, vote }: { key: string; vote: 1 | -1 | 0 }) =>
      nerdacoloApi.castVote(id, key, vote),
    // Ottimistico: il voto si vede subito, poi il server conferma.
    onMutate: async ({ key, vote }) => {
      await qc.cancelQueries({ queryKey: groupVoteKey(id) });
      const prev = qc.getQueryData<GroupVote>(groupVoteKey(id));
      if (prev) {
        const before = prev.myVotes[key];
        const tally = { ...prev.tally, [key]: { ...(prev.tally[key] ?? { yes: 0, no: 0 }) } };
        if (before === 1) tally[key]!.yes--;
        if (before === -1) tally[key]!.no--;
        if (vote === 1) tally[key]!.yes++;
        if (vote === -1) tally[key]!.no++;
        const myVotes = { ...prev.myVotes };
        if (vote === 0) delete myVotes[key];
        else myVotes[key] = vote;
        qc.setQueryData(groupVoteKey(id), { ...prev, tally, myVotes });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(groupVoteKey(id), ctx.prev);
      toast.error(t("vote.castError"));
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: groupVoteKey(id) }),
  });

  const share = async () => {
    const url = `${window.location.origin}/voto/${id}`;
    const text = t("vote.shareText");
    try {
      if (navigator.share) await navigator.share({ title: "Nerdubbio", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        toast.success(t("vote.linkCopied"));
      }
    } catch {
      /* condivisione annullata */
    }
  };

  if (q.isLoading) {
    return (
      <AppShell title={t("vote.title")} back="/gruppo">
        <p className="panel animate-pulse">{t("common.loading")}</p>
      </AppShell>
    );
  }
  if (!q.data) {
    return (
      <AppShell title={t("vote.title")} back="/gruppo">
        <p role="alert" className="mb-5 text-lg">
          {t("vote.loadError")}
        </p>
        <Link to="/gruppo" className="btn-line">
          {t("gruppo.title")}
        </Link>
      </AppShell>
    );
  }

  const v = q.data;
  const leader = voteLeader(v);

  return (
    <AppShell
      title={t("vote.title")}
      subtitle={t("vote.subtitle", { name: v.createdBy, group: v.groupName })}
      back="/gruppo"
    >
      <section className="panel mt-0" aria-live="polite">
        {leader ? (
          <Link
            to="/media/$type/$id"
            params={{ type: leader.mediaType, id: String(leader.tmdbId) }}
            className="block"
          >
            <span className="font-semibold text-primary">
              {t(v.expired ? "vote.winner" : "vote.leading")}
            </span>
            <span className="mt-1 block font-display text-[2.2rem] leading-none font-extrabold">
              {leader.title}
            </span>
          </Link>
        ) : (
          <p className="font-semibold">{t("vote.noVotesYet")}</p>
        )}
        <p className="mt-2 text-muted-foreground">
          {t("vote.votedCount", { n: v.voterCount, m: v.memberCount })}
          {v.expired && <>. {t("vote.expired")}</>}
        </p>
      </section>

      <ul className="my-4">
        {v.candidates.map((c) => {
          const tally = v.tally[c.mediaKey] ?? { yes: 0, no: 0 };
          const mine = v.myVotes[c.mediaKey];
          return (
            <li key={c.mediaKey} className="media-row">
              <Link
                to="/media/$type/$id"
                params={{ type: c.mediaType, id: String(c.tmdbId) }}
                aria-label={c.title}
              >
                <Poster src={c.posterPath} title={c.title} />
              </Link>
              <span className="min-w-0">
                <span className="line-clamp-2 leading-tight font-semibold">{c.title}</span>
                <span className="block text-[0.9375rem] text-muted-foreground">
                  {t(c.mediaType === "tv" ? "home.seriesShort" : "home.movieShort")}
                  {c.releaseYear ? ` ${c.releaseYear}` : ""}
                </span>
                <span className="block text-[0.9375rem] text-accent tabular-nums">
                  {t("vote.tally", { yes: tally.yes, no: tally.no })}
                </span>
              </span>
              {!v.expired && (
                <span className="flex gap-2">
                  <button
                    type="button"
                    aria-pressed={mine === -1}
                    aria-label={t("vote.no", { title: c.title })}
                    onClick={() => cast.mutate({ key: c.mediaKey, vote: mine === -1 ? 0 : -1 })}
                    className={`tick ${mine === -1 ? "border-destructive bg-destructive text-destructive-foreground" : ""}`}
                  >
                    <X className="size-6" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-pressed={mine === 1}
                    data-on={mine === 1}
                    aria-label={t("vote.yes", { title: c.title })}
                    onClick={() => cast.mutate({ key: c.mediaKey, vote: mine === 1 ? 0 : 1 })}
                    className="tick"
                  >
                    <Check className="size-6" aria-hidden />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {!v.expired && (
        <button type="button" onClick={() => void share()} className="btn-line">
          <Share2 aria-hidden />
          {t("vote.share")}
        </button>
      )}
    </AppShell>
  );
}
