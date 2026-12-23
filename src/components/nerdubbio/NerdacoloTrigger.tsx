import { Link } from "@tanstack/react-router";
import { ChevronRight, Dices } from "lucide-react";
import { useI18n } from "@/lib/i18n";

/** L'altra strada: venti titoli e un tiro di dado. */
export function NerdacoloTrigger() {
  const { t } = useI18n();
  return (
    <Link
      to="/nerdacolo"
      className="mt-2.5 flex min-h-14 items-center gap-3 rounded-2xl px-1 font-semibold text-accent"
    >
      <Dices className="size-6 shrink-0" aria-hidden />
      <span className="flex-1">{t("nerdacoloRoll.cta")}</span>
      <ChevronRight className="size-5 shrink-0" aria-hidden />
    </Link>
  );
}
