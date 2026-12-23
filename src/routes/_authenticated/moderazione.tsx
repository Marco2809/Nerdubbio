import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useRef } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { ConfirmDialog } from "@/components/nerdubbio/ConfirmDialog";
import { PersonLabel, personName } from "@/components/nerdubbio/PersonRow";
import { formatWhen } from "@/components/nerdubbio/comments/when";
import { useAuth } from "@/lib/auth";
import { localeToBcp47, pageTitle, useI18n } from "@/lib/i18n";
import {
  MODERATION_KEY,
  moderationApi,
  refreshPeople,
  type ModerationAction,
  type ModerationItem,
  type ModerationQueue,
} from "@/lib/php/moderation-client";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_authenticated/moderazione")({
  head: () => ({ meta: [{ title: pageTitle("moderation") }] }),
  component: ModerationPage,
});

/** Segnalazioni e immagini nuove. Chi può entrarci lo decide il server a ogni richiesta. */
function ModerationPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const qc = useQueryClient();
  const admin = !!user?.roles?.includes("admin");
  const queue = useQuery({
    queryKey: MODERATION_KEY,
    queryFn: () => moderationApi.queue(),
    enabled: admin,
  });
  const list = useRef<HTMLDivElement>(null);
  const change = useMutation({
    mutationFn: (fn: () => Promise<ModerationQueue>) => fn(),
    onSuccess: (next) => {
      qc.setQueryData(MODERATION_KEY, next);
      refreshPeople(qc);
      // La scheda gestita sparisce: il focus resta sull'elenco.
      list.current?.focus({ preventScroll: true });
      toast.success(t("moderation.done"));
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!admin) return <Navigate to="/profile" replace />;
  const { data } = queue;
  return (
    <AppShell title={t("moderation.title")} back="/profile">
      <div ref={list} tabIndex={-1} className="outline-none">
        {queue.isLoading && <p className="text-muted-foreground">{t("common.loading")}</p>}
        {queue.isError && (
          <div className="panel" role="alert">
            <p className="font-semibold">{t("moderation.error")}</p>
            <button type="button" onClick={() => void queue.refetch()} className="btn-line mt-3">
              {t("media.retry")}
            </button>
          </div>
        )}
        {data?.items.length === 0 && (
          <p className="text-lg text-muted-foreground">{t("moderation.empty")}</p>
        )}
        {data?.items.map((item) => (
          <Item
            key={`${item.kind}-${item.target_id}`}
            item={item}
            busy={change.isPending}
            onAction={(action) =>
              change.mutate(() => moderationApi.resolve(item.kind, item.target_id, action))
            }
          />
        ))}
        {!!data?.suspended.length && (
          <section className="mt-9">
            <h2 className="mb-3 text-[1.9rem]">{t("moderation.suspended")}</h2>
            <ul className="entries">
              {data.suspended.map((p) => (
                <li key={p.handle}>
                  <PersonLabel person={p} />
                  <button
                    type="button"
                    disabled={change.isPending}
                    onClick={() => change.mutate(() => moderationApi.restore(p.handle))}
                    aria-label={t("moderation.restoreName", { name: personName(p) })}
                    className="min-h-11 shrink-0 text-accent"
                  >
                    {t("moderation.restore")}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </AppShell>
  );
}

function Item({
  item,
  busy,
  onAction,
}: {
  item: ModerationItem;
  busy: boolean;
  onAction: (action: ModerationAction) => void;
}) {
  const { t, locale } = useI18n();
  const { media } = item;
  const notes = item.reports.filter((r) => r.note);
  return (
    <article className="panel">
      <p className="mb-3 leading-snug">
        {media ? (
          <Link
            to="/media/$type/$id"
            params={{ type: media.type, id: `${media.type}-${media.id}` }}
            className="font-semibold break-words text-accent underline underline-offset-4"
          >
            {t("moderation.commentOn", {
              title:
                media.title ?? t(media.type === "tv" ? "moderation.aShow" : "moderation.aMovie"),
            })}
          </Link>
        ) : (
          <span className="font-semibold">{t("moderation.profile")}</span>
        )}
        <span className="block text-[0.9375rem] text-muted-foreground">
          {formatWhen(item.since, t, localeToBcp47(locale))}
        </span>
      </p>
      {/* Il profilo di chi è sospeso non si apre: per tutti gli altri non esiste più. */}
      {item.suspended ? (
        <div className="flex">
          <PersonLabel person={item.author} />
        </div>
      ) : (
        <Link to="/u/$handle" params={{ handle: item.author.handle }} className="flex">
          <PersonLabel person={item.author} />
        </Link>
      )}
      <p className="mt-2 text-[0.9375rem] text-muted-foreground">
        {item.reports.length > 0
          ? [
              t("moderation.reports", { n: item.reports.length }),
              ...new Set(item.reports.map((r) => t(`safety.${r.reason}`))),
            ].join(", ")
          : t("moderation.newImage")}
        {item.hidden && `. ${t("moderation.hidden")}`}
        {item.suspended && `. ${t("moderation.isSuspended")}`}
      </p>
      {item.text && <p className="mt-2 break-words whitespace-pre-wrap">{item.text}</p>}
      {item.image && <img src={item.image} alt="" className="mt-2 max-h-64 rounded-xl" />}
      {notes.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-muted-foreground">
          {notes.map((r, i) => (
            <li key={i}>{r.note}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onAction("keep")}
          className="pill bg-surface-2"
        >
          {t(item.hidden ? "moderation.show" : "moderation.keep")}
        </button>
        {item.kind === "comment" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction("remove")}
            className="pill bg-surface-2"
          >
            {t(item.hidden ? "moderation.keepHidden" : "moderation.remove")}
          </button>
        ) : (
          <ConfirmDialog
            title={t("moderation.resetTitle", { name: personName(item.author) })}
            text={t("moderation.resetText")}
            confirm={t("moderation.reset")}
            onConfirm={() => onAction("remove")}
          >
            <button type="button" disabled={busy} className="pill bg-surface-2 text-destructive">
              {t("moderation.reset")}
            </button>
          </ConfirmDialog>
        )}
        {!item.suspended && (
          <ConfirmDialog
            title={t("moderation.suspendTitle", { name: personName(item.author) })}
            text={t("moderation.suspendText")}
            confirm={t("moderation.suspend")}
            onConfirm={() => onAction("suspend")}
          >
            <button type="button" disabled={busy} className="pill bg-surface-2 text-destructive">
              {t("moderation.suspend")}
            </button>
          </ConfirmDialog>
        )}
      </div>
    </article>
  );
}
