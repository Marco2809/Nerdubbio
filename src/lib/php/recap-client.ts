import type { Locale } from '@/lib/i18n';
import { api } from '@/lib/php/client';

export interface RecapSceneCharacter {
  name: string;
  note?: string;
}

export interface RecapScene {
  layout?: string;
  title?: string;
  subtitle?: string;
  motif?: string;
  emotion?: string;
  characters?: RecapSceneCharacter[];
  quote?: { text: string; speaker?: string };
  stats?: { label: string; value: string }[];
  items?: string[];
  /** Episodio in cui accade il beat (chip "Ep. N"). */
  ep?: number;
  dur: number;
  // Retrocompat con i vecchi recap in cache.
  label?: string;
  caption?: string;
}

export interface RecapResult {
  scenes: RecapScene[];
  model: string;
  cached: boolean;
}

export interface RecapEpisodeInput {
  n: number;
  t: string;
  o: string;
}

export interface RecapCastInput {
  c: string; // nome personaggio
  a?: string; // attore
}

export interface RecapInput {
  type: 'movie' | 'tv';
  tmdbId: number;
  season?: string;
  lang: Locale;
  title: string;
  year?: number | null;
  genres?: string[];
  plot: string;
  episodes?: RecapEpisodeInput[];
  cast?: RecapCastInput[];
}

/** Una scena del trailer. Tempi in battute; f = punto da tenere al centro, z = zoom da/a. */
export interface TrailerScene {
  /** Durata. */
  b: number;
  /** Comincia un pezzo nuovo della barra in alto. */
  atto?: 1;
  /** Il racconto della scena: una o due frasi intere, che si capiscono da sole. */
  t?: string;
  /** Quando o dove succede: «Nel passato», «Tre mesi dopo». */
  quando?: string;
  /** Chi è il personaggio della carta, per chi non se lo ricorda. */
  ruolo?: string;
  /** Righe di testo: [battuta in cui entrano, testo, 1 se in giallo]. */
  r?: [number, string, 1?][];
  /** Battuta dell'impatto. */
  colpo?: number;
  foto?: string;
  f?: [number, number];
  f2?: [number, number];
  z?: [number, number];
  entra?: 'carta';
  sfuma?: 1;
  fessure?: 1;
  /** Solo testo su fondo scuro. */
  nero?: 1;
  /** Carta di un personaggio che si gira. */
  volto?: string;
  titolo?: string[];
  sotto?: string;
  /** Personaggi in fila: chi ha una battuta si gira di spalle in quel momento. */
  mazzo?: [string, number?][];
  coda?: string[];
  /** Titolo sopra le carte del mazzo, al posto di «Chi è rimasto». */
  testata?: string;
  /** Un numero che sale fino al valore. */
  numero?: { valore: number; testo: string };
  /** Un anno intero: quante puntate ogni giorno. */
  giorni?: number[];
  /** Un episodio: la sua foto su una carta e due righe da leggere. `segue`: stessa carta di prima. */
  puntata?: { foto: string; titolo: string; testo: string; segue?: 1 };
}

export interface TrailerScript {
  /** Secondi per battuta: la colonna sonora è scritta sugli stessi tempi. */
  battuta: number;
  tinta?: [number, number, number];
  /** Lingua per numeri e mesi (BCP 47); senza, italiano. */
  lingua?: string;
  /** I "volti" sono locandine: restano a colori. */
  copertine?: 1;
  /** File TMDB delle scene ("locandina" è obbligatoria) e dei ritratti. */
  foto: Record<string, string>;
  volti: Record<string, string>;
  scene: TrailerScene[];
}

/** Racconto scritto della stagione, con il finale. Nei testi vale solo **grassetto**. */
export interface RecapStory {
  breve: string;
  capitoli: { titolo: string; episodi: string; testo: string[] }[];
  finale: string[];
  /** `personaggio`: come si chiama nel cast di TMDB, se diverso dal nome mostrato. */
  chi: { nome: string; personaggio?: string; chi: string; fine: string }[];
  ricorda: { titolo: string; testo: string }[];
  fonte: { nome: string; url: string };
  /** Da dove viene il riassunto di ciò che è successo prima, se è un'altra pagina. */
  fontePrima?: { nome: string; url: string };
  /** Copione del trailer: se manca, la stagione ha solo il video generato. */
  trailer?: TrailerScript;
}

export const storyQuery = (tmdbId: number, season: number, lang: Locale) => ({
  queryKey: ['recap', 'story', tmdbId, season, lang] as const,
  queryFn: async () =>
    (
      await api<{ story: RecapStory | null }>('/api/recap.php?action=story', 'POST', {
        tmdbId,
        season,
        lang,
      })
    ).story,
  staleTime: 1000 * 60 * 60,
});

/** Le frasi scritte per gli episodi chiesti (chiave S1E3); mancano quelle non ancora scritte. */
export const episodeLines = (tmdbId: number, episodes: string[], lang: Locale) =>
  api<{ episodes: Record<string, string[]>; fonte: RecapStory['fonte'] | null }>(
    '/api/recap.php?action=episodes',
    'POST',
    { tmdbId, episodes, lang },
  );

export const recapApi = {
  generate(input: RecapInput): Promise<RecapResult> {
    return api<RecapResult>('/api/recap.php?action=get', 'POST', input);
  },
};
