import { useQuery } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";
import { itaApi, type EpisodeKind } from "@/lib/php/ita-client";

const LABEL: Record<EpisodeKind, string> = {
  canon: "media.epCanon",
  filler: "media.epFiller",
  mixed: "media.epMixed",
};

/** Canon e filler di una serie: null se non è un anime o la fonte non lo conosce. */
export function useFiller(tmdbId: number, enabled = true) {
  return useQuery({
    queryKey: ["filler", tmdbId],
    queryFn: () => itaApi.filler(`tv-${tmdbId}`),
    enabled: enabled && tmdbId > 0,
    staleTime: 1000 * 60 * 60,
    retry: false,
  }).data?.filler;
}

/** Il filler si nota scorrendo l'elenco, il canon resta una nota come le altre. */
export function EpisodeKindLabel({ kind }: { kind: EpisodeKind }) {
  const { t } = useI18n();
  return (
    <span className="episode-kind" data-kind={kind}>
      {t(LABEL[kind])}
    </span>
  );
}
