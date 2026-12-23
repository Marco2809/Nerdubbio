import type { Locale } from "@/lib/i18n";
import de from "./de";
import en from "./en";
import es from "./es";
import fr from "./fr";
import it from "./it";

export { CONTACT_EMAIL } from "./contact";

export type LegalDoc = "privacy" | "terms";
/** Titolo, paragrafi, eventuale elenco. `{{email}}` diventa un link. */
export type LegalSection = readonly [
  title: string,
  paragraphs: readonly string[],
  list?: readonly string[],
];
export type LegalText = Record<LegalDoc, readonly LegalSection[]>;

/** Da cambiare ogni volta che cambia il senso di un testo, in tutte le lingue insieme. */
export const LEGAL_UPDATED = "2026-12-24";
export const LEGAL: Record<Locale, LegalText> = { it, en, de, es, fr };
