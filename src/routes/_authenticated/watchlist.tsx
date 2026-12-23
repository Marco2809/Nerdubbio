import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  Captions,
  MessageSquareCheck,
  MessageSquareMore,
  MessageSquareOff,
} from "lucide-react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { LibraryGrid } from "@/components/nerdubbio/LibraryGrid";
import { LibrarySearch } from "@/components/nerdubbio/LibrarySearch";
import { useUserStore, type UserMediaEntry } from "@/lib/user-store";
import { entryToDisplayItem, filterByQuery, type LibraryDisplayItem } from "@/lib/library-display";
import { itaApi, itaBadge, type ItaKind, type ItaState } from "@/lib/php/ita-client";
import { arrivingShort, arrivingText } from "@/lib/ita-format";
import { useI18n, pageTitle, localeToBcp47 } from "@/lib/i18n";

const TAB_VALUES = [
  "plan_to_watch",
  "watching",
  "all",
  "completed",
  "favorite",
  "paused",
  "dropped",
] as const;

export const Route = createFileRoute("/_authenticated/watchlist")({
  head: () => ({ meta: [{ title: pageTitle("watchlist") }] }),
  validateSearch: (s: Record<string, unknown>): { tab?: (typeof TAB_VALUES)[number] } => ({
    tab: (TAB_VALUES as readonly string[]).includes(s.tab as string)
      ? (s.tab as (typeof TAB_VALUES)[number])
      : undefined,
  }),
  component: LibraryPage,
});

type SortKey = "recent" | "added" | "title" | "mine";
type KindFilter = "all" | ItaKind;

// Doppiaggio italiano: icona sulla locandina, nome per i lettori di schermo.
const ITA_BADGE_CLASS: Record<string, string> = {
  completa: "bg-neon text-background",
  in_corso: "bg-primary text-background",
  inedita: "bg-destructive text-background",
  ignoto: "bg-background text-foreground",
};
const ITA_ICON: Record<ItaState, typeof MessageSquareCheck> = {
  completa: MessageSquareCheck,
  in_corso: MessageSquareMore,
  inedita: MessageSquareOff,
  ignoto: MessageSquareCheck,
};

const MAIN_TABS = ["watching", "plan_to_watch", "completed"] as const;
const OTHER_TABS = ["favorite", "paused", "dropped", "all"] as const;
type Tab = (typeof TAB_VALUES)[number];

function inTab(entry: UserMediaEntry, tab: Tab) {
  return tab === "all" || (tab === "favorite" ? !!entry.favorite : entry.status === tab);
}

function LibraryPage() {
  const { t, locale } = useI18n();
  const bcp47 = localeToBcp47(locale);
  const { state } = useUserStore();
  const navigate = useNavigate({ from: "/watchlist" });
  const all = useMemo(
    () =>
      Object.values(state.media)
        .map(entryToDisplayItem)
        .filter((x): x is LibraryDisplayItem => !!x),
    [state.media],
  );
  const count = (tab: Tab) => all.filter((i) => inTab(i.entry, tab)).length;
  // La scheda sta nell'indirizzo: tornando da un titolo si ritrova quella di prima.
  const tab = Route.useSearch().tab ?? (count("watching") > 0 ? "watching" : "plan_to_watch");
  const setTab = (next: Tab) => void navigate({ search: { tab: next }, replace: true });
  const [sort, setSort] = useState<SortKey>("recent");
  const [kind, setKind] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  // tipo (film/serie/anime) ed edizione italiana dei titoli: dalla cache del server, una volta
  const itaQuery = useQuery({
    queryKey: ["ita", "map"],
    queryFn: () => itaApi.map(),
    staleTime: 1000 * 60 * 30,
  });
  const ita = itaQuery.data?.items;

  const list = useMemo(() => {
    const kindOf = (i: LibraryDisplayItem): ItaKind =>
      ita?.[i.id]?.kind ?? (i.type === "movie" ? "film" : "serie");
    const recent = (e: UserMediaEntry) => e.lastWatchedAt ?? e.updatedAt ?? e.addedAt ?? "";
    const compare: Record<SortKey, (a: LibraryDisplayItem, b: LibraryDisplayItem) => number> = {
      title: (a, b) => a.title.localeCompare(b.title),
      mine: (a, b) => (b.entry.rating ?? 0) - (a.entry.rating ?? 0),
      added: (a, b) => (b.entry.addedAt ?? "").localeCompare(a.entry.addedAt ?? ""),
      recent: (a, b) => recent(b.entry).localeCompare(recent(a.entry)),
    };
    const items = all.filter((i) => inTab(i.entry, tab) && (kind === "all" || kindOf(i) === kind));
    return filterByQuery(items, query).sort(compare[sort]);
  }, [all, tab, kind, sort, query, ita]);

  const label = (id: Tab) =>
    id === "all"
      ? t("watchlist.tabAll")
      : id === "completed"
        ? t("library.tabMoviesWatched")
        : t(`status.${id}`);

  const itaMark = (item: LibraryDisplayItem) => {
    const info = ita?.[item.id];
    const b = itaBadge(info);
    const arr = info?.arriving;
    if (!b && !arr) return null;
    const sub = !!b && /SUB/.test(b.text) && b.state !== "inedita";
    const Icon = sub ? Captions : b ? ITA_ICON[b.state] : null;
    const arrText = arr
      ? arrivingText(arr, t, bcp47) + (arr.italy ? "" : ` (${t("ita.arriving.originalOnly")})`)
      : "";
    return (
      <span className="absolute right-1.5 top-1.5 flex flex-col items-end gap-1">
        {b && Icon && (
          <span
            role="img"
            aria-label={t(`ita.state.${b.state}`) + (sub ? `, ${t("ita.langSub")}` : "")}
            className={`grid size-6 place-items-center rounded-full ${ITA_BADGE_CLASS[b.state]}`}
          >
            <Icon className="size-3.5" aria-hidden />
          </span>
        )}
        {arr && (
          <span
            role="img"
            aria-label={arrText}
            className={`flex h-6 items-center gap-1 rounded-full px-2 text-xs font-bold ${
              arr.italy ? "bg-foreground text-background" : "bg-background text-foreground"
            }`}
          >
            <CalendarDays className="size-3" aria-hidden /> {arrivingShort(arr, bcp47)}
          </span>
        )}
      </span>
    );
  };

  return (
    <AppShell title={t("watchlist.title")}>
      <div className="segments">
        {MAIN_TABS.map((id) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label(id)}
            <small className="tabular-nums">{count(id)}</small>
          </button>
        ))}
      </div>

      <LibrarySearch value={query} onChange={setQuery} />

      <div className="pills mt-2">
        <select
          className="pill"
          value={kind}
          aria-label={t("watchlist.kindLabel")}
          onChange={(e) => setKind(e.target.value as KindFilter)}
        >
          {(["all", "film", "serie", "anime"] as const).map((k) => (
            <option key={k} value={k}>
              {t(k === "all" ? "watchlist.kindAll" : `watchlist.kind.${k}`)}
            </option>
          ))}
        </select>
        <select
          className="pill"
          value={sort}
          aria-label={t("library.sortBy")}
          onChange={(e) => setSort(e.target.value as SortKey)}
        >
          <option value="recent">{t("watchlist.sortRecent")}</option>
          <option value="added">{t("watchlist.sortAdded")}</option>
          <option value="title">{t("watchlist.sortTitle")}</option>
          <option value="mine">{t("watchlist.sortMine")}</option>
        </select>
        {OTHER_TABS.filter((id) => id === tab || count(id) > 0).map((id) => (
          <button
            key={id}
            type="button"
            className="pill"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label(id)}
          </button>
        ))}
      </div>

      <LibraryGrid
        items={list}
        badge={itaMark}
        emptyText={query || kind !== "all" ? t("library.noMatch") : t("watchlist.empty")}
      />
    </AppShell>
  );
}
