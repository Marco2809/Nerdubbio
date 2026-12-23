import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Loader2, Search, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { ConfirmDialog } from "@/components/nerdubbio/ConfirmDialog";
import { PersonLabel, personName } from "@/components/nerdubbio/PersonRow";
import { pageTitle, useI18n } from "@/lib/i18n";
import {
  SOCIAL_FRIENDS_KEY,
  socialApi,
  type FriendsData,
  type PublicUser,
} from "@/lib/php/social-client";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_authenticated/amici")({
  head: () => ({ meta: [{ title: pageTitle("friends") }] }),
  component: FriendsPage,
});

function FriendsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PublicUser[] | null>(null);

  const friends = useQuery({
    queryKey: SOCIAL_FRIENDS_KEY,
    queryFn: () => socialApi.friends(),
  });
  const { data } = friends;

  const change = useMutation({
    mutationFn: (fn: () => Promise<FriendsData>) => fn(),
    onSuccess: (next) => qc.setQueryData(SOCIAL_FRIENDS_KEY, next),
    onError: (e: Error) => toast.error(e.message),
  });

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    setSearching(true);
    try {
      setResults(await socialApi.search(q));
    } catch {
      toast.error(t("friends.searchError"));
    } finally {
      setSearching(false);
    }
  };

  const known = (handle: string) => {
    if (data?.friends.some((f) => f.handle === handle)) return "friend";
    if (data?.outgoing.some((f) => f.handle === handle)) return "asked";
    return data?.incoming.find((f) => f.handle === handle);
  };

  return (
    <AppShell title={t("account.friends")} back="/profile">
      <form onSubmit={(e) => void search(e)} className="flex gap-2">
        <label className="field min-w-0 flex-1">
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value) setResults(null);
            }}
            placeholder={t("friends.searchPlaceholder")}
            aria-label={t("friends.searchPlaceholder")}
          />
        </label>
        <button type="submit" disabled={searching} className="btn-main w-auto min-h-[50px]">
          {searching && <Loader2 className="animate-spin" aria-hidden />}
          {t("friends.searchBtn")}
        </button>
      </form>

      {results && (
        <People title={t("friends.results")}>
          {results.length === 0 && (
            <li role="status" className="text-muted-foreground">
              {t("friends.noResults")}
            </li>
          )}
          {results.map((u) => {
            const relation = known(u.handle);
            return (
              <Row key={u.id ?? u.handle} user={u}>
                {relation === "friend" ? (
                  <Check className="size-6 text-neon" aria-label={t("friends.yourFriends")} />
                ) : relation === "asked" ? (
                  <span className="max-w-24 text-right text-sm leading-tight text-muted-foreground">
                    {t("friends.pending")}
                  </span>
                ) : (
                  !relation && (
                    <button
                      type="button"
                      disabled={change.isPending}
                      onClick={() =>
                        change.mutate(() => socialApi.friendRequest(u.handle.replace(/^@/, "")))
                      }
                      className="pill"
                    >
                      {t("friends.add")}
                    </button>
                  )
                )}
              </Row>
            );
          })}
        </People>
      )}

      {friends.isLoading && <p className="panel animate-pulse">{t("common.loading")}</p>}
      {friends.isError && (
        <div role="alert" className="panel">
          <p>{t("friends.loadError")}</p>
          <button
            type="button"
            onClick={() => void friends.refetch()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      )}

      {data && data.incoming.length > 0 && (
        <People title={t("friends.incoming")}>
          {data.incoming.map((u) => (
            <Row key={u.requester_id ?? u.handle} user={u}>
              <span className="flex gap-2">
                <button
                  type="button"
                  disabled={change.isPending}
                  aria-label={t("friends.decline", { name: personName(u) })}
                  onClick={() =>
                    change.mutate(() => socialApi.friendRespond(u.requester_id!, false))
                  }
                  className="tick"
                >
                  <X className="size-6" aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={change.isPending}
                  data-on
                  aria-label={t("friends.accept", { name: personName(u) })}
                  onClick={() =>
                    change.mutate(() => socialApi.friendRespond(u.requester_id!, true))
                  }
                  className="tick"
                >
                  <Check className="size-6" aria-hidden />
                </button>
              </span>
            </Row>
          ))}
        </People>
      )}

      {data && (
        <People title={t("friends.yourFriends")}>
          {data.friends.length === 0 && (
            <li className="text-muted-foreground">{t("friends.noFriends")}</li>
          )}
          {data.friends.map((u) => (
            <Row key={u.id ?? u.handle} user={u} link>
              <ConfirmDialog
                title={t("friends.removeTitle", { name: personName(u) })}
                text={t("friends.removeHint")}
                confirm={t("friends.remove")}
                onConfirm={() => change.mutate(() => socialApi.friendRemove(u.id!))}
              >
                <button
                  type="button"
                  disabled={change.isPending}
                  className="min-h-11 px-2 font-semibold text-accent"
                >
                  {t("friends.remove")}
                </button>
              </ConfirmDialog>
            </Row>
          ))}
        </People>
      )}

      {data && data.outgoing.length > 0 && (
        <People title={t("friends.pending")}>
          {data.outgoing.map((u) => (
            <Row key={u.target_id ?? u.handle} user={u} />
          ))}
        </People>
      )}
    </AppShell>
  );
}

function People({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="mb-2 text-[1.9rem]">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function Row({ user, link, children }: { user: PublicUser; link?: boolean; children?: ReactNode }) {
  return (
    <li className="flex min-h-[4.25rem] items-center gap-3">
      {link ? (
        <Link to="/u/$handle" params={{ handle: user.handle }} className="flex min-w-0 flex-1">
          <PersonLabel person={user} />
        </Link>
      ) : (
        <PersonLabel person={user} />
      )}
      {children}
    </li>
  );
}
