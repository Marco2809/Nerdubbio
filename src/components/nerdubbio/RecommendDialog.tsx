import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { recommendApi, type RecoFriend } from "@/lib/php/recommend-client";
import "./tonight.css";

export function RecommendDialog({
  mediaKey,
  mediaType,
  title,
  posterUrl,
  year,
}: {
  mediaKey: string;
  mediaType?: "tv" | "movie";
  title: string;
  posterUrl?: string | null;
  year?: number;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  const q = useQuery({
    queryKey: ["reco-friends", mediaKey],
    queryFn: () => recommendApi.friendsFor(mediaKey),
    enabled: open,
    staleTime: 30_000,
  });
  const friends = q.data?.friends ?? [];

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const send = async () => {
    if (selected.size === 0) return;
    setSending(true);
    try {
      const res = await recommendApi.send({
        mediaKey,
        mediaType,
        title,
        posterUrl,
        year,
        friendIds: [...selected],
        message: message.trim() || undefined,
      });
      toast.success(t("recommend.sent", { n: res.sent }));
      setOpen(false);
      setSelected(new Set());
      setMessage("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const stateLabel = (f: RecoFriend) =>
    f.state === "seen"
      ? t("recommend.stateSeen")
      : f.alreadySent
        ? t("recommend.stateSent")
        : f.state === "listed"
          ? t("recommend.stateListed")
          : `@${f.handle}`;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="round" aria-label={t("recommend.action")}>
          <Send aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="pr-10">{t("recommend.title")}</DialogTitle>
        <DialogDescription className="sr-only">{title}</DialogDescription>

        {q.isLoading ? (
          <Loader2 className="mx-auto my-8 size-7 animate-spin text-accent" aria-hidden />
        ) : q.isError ? (
          <div role="alert">
            <p className="font-semibold">{t("recommend.loadError")}</p>
            <button type="button" onClick={() => void q.refetch()} className="btn-line mt-3">
              {t("media.retry")}
            </button>
          </div>
        ) : friends.length === 0 ? (
          <>
            <p>{t("recommend.noFriends")}</p>
            <Link to="/amici" className="btn-main">
              {t("recommend.findFriends")}
            </Link>
          </>
        ) : (
          <>
            <div className="entries max-h-[42dvh] overflow-y-auto">
              {friends.map((f) => {
                const seen = f.state === "seen";
                const name = f.display_name || `@${f.handle}`;
                return (
                  <label key={f.id} className={seen ? "text-muted-foreground" : "cursor-pointer"}>
                    <span
                      aria-hidden
                      className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 font-bold"
                    >
                      {f.avatar_url ? (
                        <img src={f.avatar_url} alt="" className="size-full object-cover" />
                      ) : (
                        name.charAt(0).toUpperCase()
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{name}</span>
                      <span className="block truncate text-[0.9375rem] font-normal text-muted-foreground">
                        {stateLabel(f)}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={selected.has(f.id)}
                      disabled={seen}
                      onChange={() => toggle(f.id)}
                      className="size-6 shrink-0 accent-primary"
                    />
                  </label>
                );
              })}
            </div>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={500}
              rows={2}
              aria-label={t("recommend.messagePlaceholder")}
              placeholder={t("recommend.messagePlaceholder")}
              className="field"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={selected.size === 0 || sending}
              className="btn-main"
            >
              {sending && <Loader2 className="animate-spin" aria-hidden />}
              {t("recommend.send")}
              {selected.size > 1 ? ` (${selected.size})` : ""}
            </button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
