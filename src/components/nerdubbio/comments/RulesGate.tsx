import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { moderationApi } from "@/lib/php/moderation-client";
import { toast } from "@/lib/toast";

/** Chi non ha ancora accettato le regole le vede al posto del campo per scrivere. */
export function RulesGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { user, patchUser } = useAuth();
  const field = useRef<HTMLDivElement>(null);
  const accept = useMutation({
    mutationFn: () => moderationApi.acceptTerms(),
    onSuccess: () => patchUser({ terms_accepted: true }),
    onError: (e: Error) => toast.error(e.message),
  });
  const open = !user || user.terms_accepted;
  // Chi ha appena accettato voleva scrivere: si trova già nel campo.
  useEffect(() => {
    if (open && accept.isSuccess) field.current?.querySelector("textarea")?.focus();
  }, [open, accept.isSuccess]);
  if (open) {
    return (
      <div ref={field} className="contents">
        {children}
      </div>
    );
  }
  return (
    <div className="panel mt-0">
      <p className="text-lg font-bold">{t("safety.rulesTitle")}</p>
      <p className="mt-1 leading-relaxed">{t("safety.rulesText")}</p>
      <Link
        to="/termini"
        className="inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-4"
      >
        {t("safety.rulesRead")}
      </Link>
      <button
        type="button"
        disabled={accept.isPending}
        onClick={() => accept.mutate()}
        className="btn-main mt-1"
      >
        {accept.isPending && <Loader2 className="animate-spin" aria-hidden />}
        {t("safety.rulesAccept")}
      </button>
    </div>
  );
}
