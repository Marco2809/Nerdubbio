import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Image as ImageIcon, Loader2, Smile, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n";
import {
  commentRepliesKey,
  commentsApi,
  mediaCommentsKey,
  type MediaComment,
} from "@/lib/php/comments-client";
import { uploadCommentImage } from "@/lib/php/comment-media-client";
import { GifPicker } from "@/components/nerdubbio/GifPicker";
import { CommentBubble } from "./comments/CommentBubble";
import { RulesGate } from "./comments/RulesGate";

const EMOJIS = ["😀","😂","😍","🥰","😎","🤔","😢","😭","😡","👍","👎","🙏","🔥","💯","🎉","❤️","💔","😱","🤯","👏","🙌","😅","😴","🤩","😬","🤗","😏","🥳","💀","👀","✨","⭐"];

function ThreadComment({
  comment,
  type,
  tmdbId,
}: {
  comment: MediaComment;
  type: "tv" | "movie"; tmdbId: number }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyBody, setReplyBody] = useState("");

  const repliesQ = useQuery({
    queryKey: commentRepliesKey(comment.id),
    queryFn: () => commentsApi.replies(comment.id),
    enabled: expanded,
    staleTime: 1000 * 30,
  });
  const replies = repliesQ.data?.replies ?? [];

  const replyMut = useMutation({
    mutationFn: () => commentsApi.create(type, tmdbId, replyBody.trim(), false, { parentId: comment.id }),
    onSuccess: () => {
      setReplyBody("");
      setReplyOpen(false);
      setExpanded(true);
      void qc.invalidateQueries({ queryKey: commentRepliesKey(comment.id) });
      void qc.invalidateQueries({ queryKey: ["media-comments", type, tmdbId] });
      toast.success(t("comments.published"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => commentsApi.delete(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: commentRepliesKey(comment.id) });
      void qc.invalidateQueries({ queryKey: ["media-comments", type, tmdbId] });
      toast.success(t("comments.deleted"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <CommentBubble
      comment={comment}
      onDelete={comment.is_mine ? () => deleteMut.mutate(comment.id) : undefined}
      deleting={deleteMut.isPending}
    >
      <button
        type="button"
        aria-expanded={replyOpen}
        onClick={() => setReplyOpen((v) => !v)}
        className="min-h-11 font-semibold text-accent"
      >
        {t("comments.reply")}
      </button>
      {comment.reply_count > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="min-h-11 font-semibold text-accent"
        >
          {t("comments.replies", { n: comment.reply_count })}
        </button>
      )}
      {replyOpen && (
        <div className="w-full pb-2">
          <RulesGate>
          <textarea
            value={replyBody}
            onChange={(e) => setReplyBody(e.target.value)}
            maxLength={2000}
            rows={2}
            aria-label={t("comments.replyPlaceholder")}
            placeholder={t("comments.replyPlaceholder")}
            className="field"
          />
          <button
            type="button"
            disabled={!replyBody.trim() || replyMut.isPending}
            onClick={() => replyMut.mutate()}
            className="btn-line mt-2"
          >
            {t("comments.publish")}
          </button>
          </RulesGate>
        </div>
      )}
      {expanded && (
        <div className="w-full">
          {repliesQ.isLoading && (
            <p className="py-2 text-muted-foreground">{t("comments.loading")}</p>
          )}
          {repliesQ.isError && (
            <p className="py-2 text-destructive">{t("comments.loadError")}</p>
          )}
          {replies.map((r) => (
            <CommentBubble
              key={r.id}
              comment={r}
              onDelete={r.is_mine ? () => deleteMut.mutate(r.id) : undefined}
              deleting={deleteMut.isPending}
            />
          ))}
        </div>
      )}
    </CommentBubble>
  );
}

export function EpisodeCommentsSection({ type, tmdbId, season, episode }: { type: "tv" | "movie"; tmdbId: number; season: number; episode: number }) {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [body, setBody] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [rating, setRating] = useState<number | "">("");
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showGif, setShowGif] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const target = { season, episode };
  const queryKey = mediaCommentsKey(type, tmdbId, "all", target);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => commentsApi.list(type, tmdbId, "all", 0, target),
    enabled: tmdbId > 0,
    staleTime: 1000 * 60,
  });

  const createMut = useMutation({
    mutationFn: () => commentsApi.create(type, tmdbId, body.trim(), spoiler, {
      season, episode, rating: rating === "" ? undefined : rating, mediaUrl: mediaUrl ?? undefined,
    }),
    onSuccess: (res) => {
      setBody("");
      setSpoiler(false);
      setRating("");
      setMediaUrl(null);
      setShowEmoji(false);
      qc.setQueryData(queryKey, (prev: typeof data) =>
        prev ? { ...prev, comments: [res.comment, ...prev.comments], total: prev.total + 1 } : prev,
      );
      toast.success(t("comments.published"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const comments = data?.comments ?? [];
  const canSubmit = (body.trim().length > 0 || !!mediaUrl) && !createMut.isPending;

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setUploading(true);
    try {
      const res = await uploadCommentImage(f);
      setMediaUrl(res.url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <section data-focus-home tabIndex={-1} className="mt-9 outline-none">
      <h2 className="mb-3 text-[1.9rem]">{t("comments.title")}</h2>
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

      {mediaUrl && (
        <div className="relative mt-3 inline-block">
          <img src={mediaUrl} alt="" className="max-h-40 rounded-xl" />
          <button
            type="button"
            onClick={() => setMediaUrl(null)}
            aria-label={t("comments.removeImage")}
            className="round absolute top-2 right-2"
          >
            <X aria-hidden />
          </button>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="pill"
          aria-expanded={showEmoji}
          aria-label={t("comments.emoji")}
          onClick={() => setShowEmoji((v) => !v)}
        >
          <Smile className="size-5" aria-hidden />
        </button>
        <button type="button" className="pill" onClick={() => setShowGif(true)}>
          GIF
        </button>
        <button
          type="button"
          className="pill"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          aria-label={t("comments.addImage")}
        >
          {uploading ? (
            <Loader2 className="size-5 animate-spin" aria-hidden />
          ) : (
            <ImageIcon className="size-5" aria-hidden />
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => void handleFile(e)}
        />
        <select
          value={rating}
          aria-label={t("comments.rating")}
          onChange={(e) => setRating(e.target.value === "" ? "" : Number(e.target.value))}
          className="pill"
        >
          <option value="">{t("comments.rating")}</option>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}/10
            </option>
          ))}
        </select>
      </div>

      {showEmoji && (
        <div className="panel mt-2 grid grid-cols-7 p-2">
          {EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => setBody((b) => b + e)}
              className="min-h-11 text-2xl leading-none"
            >
              {e}
            </button>
          ))}
        </div>
      )}

      {(body.trim() || mediaUrl) && (
        <>
          <label className="mt-1 flex min-h-11 items-center gap-3">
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
        </>
      )}

      {showGif && (
        <GifPicker
          onSelect={(url) => {
            setMediaUrl(url);
            setShowGif(false);
          }}
          onClose={() => setShowGif(false)}
        />
      )}
      </RulesGate>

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
        <p className="mt-5 text-muted-foreground">{t("comments.emptyAll")}</p>
      )}
      <div className="mt-3 divide-y divide-border">
        {comments.map((c) => (
          <ThreadComment key={c.id} comment={c} type={type} tmdbId={tmdbId} />
        ))}
      </div>
    </section>
  );
}
