import type { useI18n } from "@/lib/i18n";

/** Nome tradotto di un genere canonico ("Sci-Fi"); se non lo conosciamo resta com'è. */
export function genreLabel(t: ReturnType<typeof useI18n>["t"], genre: string): string {
  const key = `genres.${genre.toLowerCase().replace(/[^a-z]/g, "")}`;
  const label = t(key);
  return label === key ? genre : label;
}
