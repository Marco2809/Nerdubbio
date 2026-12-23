// Nomi brand, non tradotti.
/** Piattaforme streaming selezionabili (nomi mostrati e salvati in user_stats.platforms). */
export const PLATFORMS = [
  "Netflix", "Prime Video", "Disney+", "Apple TV+", "Sky / NOW",
  "HBO Max", "Paramount+", "TIMVISION", "Crunchyroll", "RaiPlay", "Mediaset Infinity",
];

// Le offerte dei canali aggiuntivi non sono comprese nel servizio di base.
const aliases: Record<string, string[]> = {
  "Netflix": ["Netflix Standard with Ads", "Netflix Standard con pubblicità"],
  "Prime Video": ["Amazon Prime Video", "Amazon Prime Video with Ads", "Amazon Prime Video con pubblicità"],
  "Sky / NOW": ["NOW", "NOW TV", "Sky Go"],
  "Apple TV+": ["Apple TV"],
  "Disney+": ["Disney Plus"],
  "HBO Max": ["Max"],
  "Paramount+": ["Paramount Plus"],
};

function platformKey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function providerMatchesUser(name: string, platforms: string[]) {
  const key = platformKey(name);
  return !!key && platforms.some(p =>
    [p, ...(aliases[p] ?? [])].some(alias => platformKey(alias) === key));
}

/** Lo stesso servizio con o senza pubblicità conta una volta sola. */
export function serviceKey(name: string) {
  return platformKey(name.replace(/ (standard |basic )?(with ads|con pubblicità)$/i, ""));
}

export function uniqueServices(names: string[]) {
  const byKey = new Map<string, string>();
  for (const name of names) {
    const known = byKey.get(serviceKey(name));
    if (!known || name.length < known.length) byKey.set(serviceKey(name), name);
  }
  return [...byKey.values()];
}

type Offer = { provider_name: string; provider_id: number };
type Streaming = Partial<Record<"flatrate" | "free" | "ads", Offer[]>>;

export function streamingOffers(region?: Streaming) {
  return [...(region?.flatrate ?? []), ...(region?.free ?? []), ...(region?.ads ?? [])]
    .filter(p => p.provider_name && Number.isFinite(p.provider_id));
}
