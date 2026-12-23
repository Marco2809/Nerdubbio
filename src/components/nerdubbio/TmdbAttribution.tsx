import { useI18n } from "@/lib/i18n";

// Testo obbligatorio: i termini di TMDB lo vogliono in inglese, parola per parola.
const NOTICE =
  "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB. Streaming availability data provided by JustWatch.";

/** Attribuzione richiesta da TMDB: completa nelle impostazioni, compatta a fondo pagina. */
export function TmdbAttribution({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={`text-[0.9375rem] text-muted-foreground ${compact ? "text-center" : ""} ${className}`}>
      <img
        src="/tmdb-logo.svg"
        alt="TMDB"
        width={273}
        height={36}
        decoding="async"
        className={`h-5 w-auto ${compact ? "mx-auto" : ""}`}
      />
      {!compact && <p className="mt-3">{t("settings.tmdbCredit")}</p>}
      <p lang="en" className="mt-2 leading-relaxed">
        {NOTICE}
      </p>
    </div>
  );
}
