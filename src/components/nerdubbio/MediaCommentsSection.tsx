import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n";
import {
  commentsApi,
  mediaCommentsKey,
  type CommentScope,
  type MediaComment,
} from "@/lib/php/comments-client";
import { CommentBubble } from "./comments/CommentBubble";
import { RulesGate } from "./comments/RulesGate";

type Props = {
  mediaType: "tv" | "movie";
  tmdbId: number;
};

export function MediaCommentsSection({ mediaType, tmdbId }: Props) {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [scope, setScope] = useState<CommentScope>("all");
  const [body, setBody] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [extra, setExtra] = useState<MediaComment[]>([]);

  const queryKey = mediaCommentsKey(mediaType, tmdbId, scope);

  const { data, isLoading, isFetching, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => commentsApi.list(mediaType, tmdbId, scope, 0),
    enabled: tmdbId > 0,
    staleTime: 1000 * 60 * 2,
  });

  const createMut = useMutation({
    mutationFn: () => commentsApi.create(mediaType, tmdbId, body.trim(), spoiler),
    onSuccess: (res) => {
      setBody("");
      setSpoiler(false);
      qc.setQueryData(queryKey, (prev: typeof data) => {
        if (!prev) return prev;
        return {
          ...prev,
          comments: [res.comment, ...prev.comments],
          total: prev.total + 1,
        };
      });
      setExtra([]);
      toast.success(t("comments.published"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => commentsApi.delete(id),
    onSuccess: (_r, id) => {
      qc.setQueryData(queryKey, (prev: typeof data) => {
        if (!prev) return prev;
        return {
          ...prev,
          comments: prev.comments.filter(c => c.id !== id),
          total: Math.max(0, prev.total - 1),
        };
      });
      setExtra(prev => prev.filter(c => c.id !== id));
      toast.success(t("comments.deleted"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const loadMoreMut = useMutation({
    mutationFn: () => {
      const nextOffset = (data?.comments.length ?? 0) + extra.length;
      return commentsApi.list(mediaType, tmdbId, scope, nextOffset);
    },
    onSuccess: (res) => {
      setExtra(prev => [...prev, ...res.comments]);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function switchScope(next: CommentScope) {
    if (next === scope) return;
    setScope(next);
    setExtra([]);
  }

  const comments = [...(data?.comments ?? []), ...extra];
  const hasMore = data ? data.has_more || comments.length < data.total : false;
  const canSubmit = body.trim().length > 0 && !createMut.isPending;

  if (tmdbId <= 0) return null;

  return (
    <section data-focus-home tabIndex={-1} className="mt-5 outline-none">
      <h2 className="sr-only">{t("comments.title")}</h2>
      <RulesGate>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={2000}
        rows={3}
        aria-label={t("comments.placeholder")}
        placeholder={t("comments.placeholder")}
        className="field"
      />
      {body.trim() && (
        <div className="mt-2">
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={spoiler}
              onChange={(e) => setSpoiler(e.target.checked)}
              className="size-5 accent-primary"
            />
            {t("comments.spoiler")}
          </label>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => createMut.mutate()}
            className="btn-main mt-1"
          >
            {createMut.isPending && <Loader2 className="animate-spin" aria-hidden />}
            {t("comments.publish")}
          </button>
        </div>
      )}
      </RulesGate>

      <div className="mt-4 flex items-center gap-2">
        {(["all", "friends"] as const).map((s) => (
          <button
            key={s}
            type="button"
            className="pill"
            aria-pressed={scope === s}
            onClick={() => switchScope(s)}
          >
            {t(s === "all" ? "comments.all" : "comments.friends")}
          </button>
        ))}
      </div>

      {isLoading && <p className="mt-5 text-muted-foreground">{t("comments.loading")}</p>}
      {isError && (
        <div className="panel" role="alert">
          <p className="font-semibold">{t("comments.loadError")}</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("media.retry")}
          </button>
        </div>
      )}
      {data && comments.length === 0 && (
        <p className="mt-5 text-muted-foreground">
          {t(scope === "friends" ? "comments.emptyFriends" : "comments.emptyAll")}
        </p>
      )}

      <div className="mt-3 divide-y divide-border">
        {comments.map((c) => (
          <CommentBubble
            onGone={() => setExtra([])}
            key={c.id}
            comment={c}
            onDelete={c.is_mine ? () => deleteMut.mutate(c.id) : undefined}
            deleting={deleteMut.isPending}
          />
        ))}
      </div>

      {hasMore && (
        <button
          type="button"
          disabled={loadMoreMut.isPending || isFetching}
          onClick={() => loadMoreMut.mutate()}
          className="btn-line mt-3"
        >
          {t(loadMoreMut.isPending ? "comments.loadingMore" : "comments.loadMore")}
        </button>
      )}
    </section>
  );
}
