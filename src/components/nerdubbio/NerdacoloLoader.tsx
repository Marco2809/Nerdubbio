import type { CSSProperties } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { CardBack } from "./Cards";

/** Attesa: il mazzo si mescola. */
export function NerdacoloLoader({ title, className }: { title?: string; className?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className={cn("bleed py-10", className)}>
      <span
        aria-hidden="true"
        className="card-deck shuffling"
        style={{ "--tot": 8, "--gap": "16px" } as CSSProperties}
      >
        {Array.from({ length: 9 }, (_, k) => (
          <CardBack key={k} style={{ "--k": k } as CSSProperties} />
        ))}
      </span>
      <p className="mt-6 text-center font-display text-[1.9rem] font-extrabold leading-none">
        {title ?? t("dubbio.consultSphere")}
      </p>
    </div>
  );
}
