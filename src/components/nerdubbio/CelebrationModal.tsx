import type { CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dismissCelebration, useCelebration } from "@/lib/celebration-store";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import "./tonight.css";

const PIECES = Array.from({ length: 36 }, (_, i) => i);
const COLORS = ["var(--primary)", "var(--accent)", "var(--neon)", "var(--electric)"];

/** Coriandoli a forma di carta, solo quando una serie è finita davvero. */
function Confetti() {
  return (
    <span className="confetti" aria-hidden>
      {PIECES.map((i) => (
        <i
          key={i}
          style={
            {
              left: `${(i * 97) % 100}%`,
              background: COLORS[i % COLORS.length],
              animationDelay: `${(i % 10) * 0.12}s`,
              animationDuration: `${2.4 + ((i * 13) % 18) / 10}s`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}

export function CelebrationModal() {
  const { t, locale } = useI18n();
  const celebration = useCelebration();
  if (!celebration) return null;
  const { kind, title, airDate } = celebration;
  const date = airDate
    ? new Date(airDate).toLocaleDateString(localeToBcp47(locale), {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";
  const [headline, body] = {
    ended: ["celebration.endedTitle", "celebration.endedBody"],
    nextSeasonDated: ["celebration.seasonTitle", "celebration.nextSeasonBody"],
    caughtUpOpen: ["celebration.caughtUpTitle", "celebration.caughtUpBody"],
  }[kind] as [string, string];

  return (
    <Dialog open onOpenChange={(open) => !open && dismissCelebration()}>
      <DialogContent className="max-w-sm">
        {kind === "ended" && <Confetti />}
        <DialogTitle className="mt-6 pr-10 text-[3.4rem]">{t(headline)}</DialogTitle>
        <DialogDescription className="text-lg text-foreground">
          {t(body, { title, date })}
        </DialogDescription>
        <div className="mt-2 grid gap-2.5">
          <button type="button" onClick={dismissCelebration} className="btn-main">
            {t("celebration.close")}
          </button>
          <Link to="/dubbio" onClick={dismissCelebration} className="btn-line">
            {t("celebration.draw")}
          </Link>
        </div>
      </DialogContent>
    </Dialog>
  );
}
