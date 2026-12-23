import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Ellipsis, Trash2 } from "lucide-react";
import { SafetyDialog } from "@/components/nerdubbio/SafetyDialog";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import type { MediaComment } from "@/lib/php/comments-client";
import { translateApi } from "@/lib/php/translate-client";
import { toast } from "@/lib/toast";
import { formatWhen } from "./when";

/** Un commento: chi, quando, il testo (con traduzione e copertura degli spoiler). */
export function CommentBubble({
  comment,
  onDelete,
  deleting,
  onGone,
  children,
}: {
  comment: MediaComment;
  onDelete?: () => void;
  deleting?: boolean;
  /** Dopo una segnalazione o un blocco il commento non si vede più. */
  onGone?: () => void;
  children?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const [revealed, setRevealed] = useState(!comment.spoiler);
  const [showTranslation, setShowTranslation] = useState(false);
  const [translated, setTranslated] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const { author } = comment;
  const name = author.display_name || author.handle;
  const rating = comment.rating ?? comment.author_rating;
  const language = comment.author_language ?? "it";

  const translate = async () => {
    if (showTranslation || translated) {
      setShowTranslation(!showTranslation);
      return;
    }
    setTranslating(true);
    try {
      setTranslated((await translateApi.translate(comment.body, locale, language)).text);
      setShowTranslation(true);
    } catch {
      toast.error(t("comments.translateError"));
    } finally {
      setTranslating(false);
    }
  };

  return (
    <article className="grid grid-cols-[44px_1fr] gap-x-3 py-3">
      <Link
        to="/u/$handle"
        params={{ handle: author.handle }}
        aria-hidden
        tabIndex={-1}
        className="grid size-11 place-items-center overflow-hidden rounded-full bg-surface-2 font-bold"
      >
        {author.avatar_url ? (
          <img src={author.avatar_url} alt="" className="size-full object-cover" />
        ) : (
          name.charAt(0).toUpperCase()
        )}
      </Link>
      <div className="min-w-0">
        <div className="flex min-h-11 items-center gap-2">
          <p className="min-w-0 flex-1 leading-snug">
            <Link
              to="/u/$handle"
              params={{ handle: author.handle }}
              className="font-semibold break-words"
            >
              {name}
            </Link>
            <span className="block text-[0.9375rem] text-muted-foreground">
              {formatWhen(comment.created_at, t, localeToBcp47(locale))}
              {rating != null && (
                <span className="ml-3">
                  {t("media.score", { n: rating.toLocaleString(locale) })}
                </span>
              )}
            </span>
          </p>
          {onDelete && (
            <button
              type="button"
              disabled={deleting}
              onClick={onDelete}
              aria-label={t("comments.deleteAria")}
              className="grid size-11 shrink-0 place-items-center text-muted-foreground"
            >
              <Trash2 className="size-5" aria-hidden />
            </button>
          )}
          {!comment.is_mine && (
            <SafetyDialog kind="comment" target={comment.id} person={author} onDone={onGone}>
              <button
                type="button"
                aria-label={t("safety.more", { name })}
                className="grid size-11 shrink-0 place-items-center text-muted-foreground"
              >
                <Ellipsis className="size-5" aria-hidden />
              </button>
            </SafetyDialog>
          )}
        </div>
        {comment.hidden && (
          <p className="mt-1 text-[0.9375rem] text-muted-foreground">{t("safety.hidden")}</p>
        )}
        {revealed ? (
          <>
            {comment.body && (
              <p className="mt-1 leading-relaxed break-words whitespace-pre-wrap">
                {showTranslation && translated ? translated : comment.body}
              </p>
            )}
            {comment.media_url && (
              <img
                src={comment.media_url}
                alt=""
                loading="lazy"
                className="mt-2 max-h-64 rounded-xl"
              />
            )}
            {comment.image_pending && (
              <p className="mt-1 text-[0.9375rem] text-muted-foreground">
                {t(comment.is_mine ? "safety.imagePendingMine" : "safety.imagePending")}
              </p>
            )}
          </>
        ) : (
          <button type="button" onClick={() => setRevealed(true)} className="pill mt-1">
            {t("comments.spoilerReveal")}
          </button>
        )}
        <div className="flex flex-wrap gap-x-5">
          {!comment.is_mine && language !== locale && revealed && comment.body && (
            <button
              type="button"
              disabled={translating}
              onClick={() => void translate()}
              className="min-h-11 font-semibold text-accent"
            >
              {t(
                translating
                  ? "comments.translating"
                  : showTranslation
                    ? "comments.showOriginal"
                    : "comments.translate",
              )}
            </button>
          )}
          {children}
        </div>
      </div>
    </article>
  );
}
