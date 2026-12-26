import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronRight, Plus, X } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { CardDeck } from "@/components/nerdubbio/Cards";
import { ConfirmDialog } from "@/components/nerdubbio/ConfirmDialog";
import { PersonLabel, personName } from "@/components/nerdubbio/PersonRow";
import { pageTitle, useI18n } from "@/lib/i18n";
import { nerdacoloApi, openVoteKey } from "@/lib/php/nerdacolo-client";
import {
  SOCIAL_FRIENDS_KEY,
  SOCIAL_GROUPS_KEY,
  socialApi,
  type Group,
  type PublicUser,
} from "@/lib/php/social-client";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_authenticated/gruppo")({
  head: () => ({ meta: [{ title: pageTitle("gruppo") }] }),
  component: GroupPage,
});

type Groups = { groups: Group[] };

function GroupPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const query = useQuery({ queryKey: SOCIAL_GROUPS_KEY, queryFn: () => socialApi.groups() });
  const groups = query.data?.groups ?? [];
  const active = groups.find((g) => g.id === activeId) ?? groups[0] ?? null;

  const activeGroup = active?.id ?? "";
  const vote = useQuery({
    queryKey: openVoteKey(activeGroup),
    queryFn: () => nerdacoloApi.openVote(activeGroup),
    enabled: !!activeGroup,
    refetchOnMount: "always",
    refetchInterval: 30_000,
  }).data?.vote;

  const change = useMutation({
    mutationFn: (fn: () => Promise<Groups>) => fn(),
    onSuccess: (res) => qc.setQueryData(SOCIAL_GROUPS_KEY, res),
    onError: (e: Error) => toast.error(e.message),
  });

  const create = () => {
    if (!name.trim()) return;
    const before = new Set(groups.map((g) => g.id));
    change.mutate(() => socialApi.groupCreate(name.trim()), {
      onSuccess: (res) => {
        setName("");
        setActiveId(res.groups.find((g) => !before.has(g.id))?.id ?? null);
      },
    });
  };

  // Il server accetta solo amici: si scelgono dall'elenco invece di scriverne il nome.
  const friends = useQuery({ queryKey: SOCIAL_FRIENDS_KEY, queryFn: () => socialApi.friends() });
  const addable = (friends.data?.friends ?? []).filter(
    (f) => !active?.members.some((m) => m.handle === f.handle),
  );

  const invite = (friend: PublicUser) => {
    if (!active) return;
    change.mutate(() => socialApi.groupAddMember(active.id, friend.handle), {
      onSuccess: () => toast.success(personName(friend), { description: t("gruppo.inviteSent") }),
    });
  };

  return (
    <AppShell title={t("gruppo.title")} subtitle={t("gruppo.subtitle")} back="/profile">
      {query.isLoading && <p className="panel animate-pulse">{t("common.loading")}</p>}
      {query.isError && (
        <div role="alert" className="panel">
          <p>{t("gruppo.loadError")}</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      )}

      {groups.length > 1 && (
        <div className="pills">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              aria-pressed={active?.id === g.id}
              onClick={() => setActiveId(g.id)}
              className="pill"
            >
              {g.name}
            </button>
          ))}
        </div>
      )}

      {active && (
        <>
          {vote && (
            <Link
              to="/voto/$id"
              params={{ id: vote.id }}
              className="mt-3 flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-left font-bold"
            >
              {vote.voted || vote.isCreator
                ? t("gruppo.voteOpen")
                : t("gruppo.voteWaiting", { name: vote.createdBy })}
              <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
            </Link>
          )}
          <Link to="/dubbio" search={{ group: active.id }} className="bleed mt-3 block">
            <CardDeck />
            <span className="btn-main relative z-10">{t("gruppo.dubbioCta")}</span>
          </Link>

          <section className="mt-9">
            <h2 className="text-[1.9rem]">{active.name}</h2>
            <ul className="mt-2" aria-label={t("gruppo.members")}>
              {active.members.map((m) => (
                <li key={m.id ?? m.handle} className="flex min-h-[4.25rem] items-center gap-3">
                  <PersonLabel
                    person={m}
                    note={m.role === "owner" ? t("gruppo.admin") : undefined}
                  />
                  {active.is_owner && m.role !== "owner" && (
                    <ConfirmDialog
                      title={t("gruppo.removeTitle", { name: personName(m) })}
                      text={t("gruppo.removeHint")}
                      confirm={t("friends.remove")}
                      onConfirm={() =>
                        change.mutate(() => socialApi.groupRemoveMember(active.id, m.id!))
                      }
                    >
                      <button
                        type="button"
                        aria-label={t("gruppo.removeMember", { name: personName(m) })}
                        className="grid size-11 place-items-center text-accent"
                      >
                        <X className="size-6" aria-hidden />
                      </button>
                    </ConfirmDialog>
                  )}
                </li>
              ))}
            </ul>
            {addable.length > 0 && (
              <>
                <h3 className="mt-5 mb-2 font-body text-base font-semibold text-accent">
                  {t("gruppo.invite")}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {addable.map((f) => (
                    <button
                      key={f.id ?? f.handle}
                      type="button"
                      disabled={change.isPending}
                      onClick={() => invite(f)}
                      className="pill"
                    >
                      <Plus className="size-5 text-accent" aria-hidden />
                      {personName(f)}
                    </button>
                  ))}
                </div>
              </>
            )}
            {friends.data?.friends.length === 0 && (
              <Link
                to="/amici"
                className="inline-flex min-h-11 items-center font-semibold text-accent"
              >
                {t("gruppo.noFriends")}
              </Link>
            )}
          </section>
        </>
      )}

      {query.isSuccess && (
        <section className="mt-9">
          <h2 className="mb-3 text-[1.9rem]">{t("gruppo.newGroup")}</h2>
          <TextForm
            label={t("gruppo.namePlaceholder")}
            value={name}
            onChange={setName}
            action={t("gruppo.create")}
            busy={change.isPending}
            onSubmit={create}
          />
        </section>
      )}

      {active?.is_owner && (
        <ConfirmDialog
          title={t("gruppo.deleteTitle", { name: active.name })}
          text={t("gruppo.deleteHint")}
          confirm={t("gruppo.deleteGroup")}
          onConfirm={() => change.mutate(() => socialApi.groupDelete(active.id))}
        >
          <button
            type="button"
            disabled={change.isPending}
            className="mt-9 min-h-11 font-semibold text-destructive"
          >
            {t("gruppo.deleteGroup")}
          </button>
        </ConfirmDialog>
      )}
    </AppShell>
  );
}

function TextForm({
  label,
  value,
  onChange,
  action,
  busy,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  action: string;
  busy: boolean;
  onSubmit: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="mt-2 flex gap-2"
    >
      <span className="field min-w-0 flex-1">
        <input
          value={value}
          maxLength={60}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
          aria-label={label}
        />
      </span>
      <button
        type="submit"
        disabled={busy || !value.trim()}
        className="btn-line w-auto min-h-[50px]"
      >
        {action}
      </button>
    </form>
  );
}
