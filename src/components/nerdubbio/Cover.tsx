import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import "./tonight.css";

/** Testata con immagine a tutta larghezza, «Indietro» e, a destra, un'azione tonda. */
export function Cover({
  src,
  onBack,
  action,
  position = "center",
}: {
  src?: string | null;
  onBack: () => void;
  action?: ReactNode;
  position?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="cover">
      {src && <img src={src} alt="" decoding="async" style={{ objectPosition: position }} />}
      <button
        type="button"
        onClick={onBack}
        aria-label={t("common.back")}
        className="round left-overlay-safe top-overlay-safe absolute"
      >
        <ChevronLeft aria-hidden />
      </button>
      {action && <div className="right-overlay-safe top-overlay-safe absolute z-2">{action}</div>}
    </div>
  );
}
