import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { BackOrHome } from "@/components/nerdubbio/BackOrHome";
import { LocaleSelect } from "@/components/nerdubbio/LocaleSelect";
import { useAuth } from "@/lib/auth";
import { I18nProvider, pageTitle, translate, useDocumentTitle, useI18n } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { CONTACT_EMAIL } from "@/lib/legal/contact";
import { auth as phpAuth } from "@/lib/php/client";

/** Eliminazione senza app e senza password: la chiedono sia Google Play sia il buon senso. */
export const Route = createFileRoute("/elimina-account")({
  validateSearch: z.object({ token: z.string().optional().catch(undefined) }),
  head: () => ({
    meta: [
      { title: pageTitle("deleteAccount") },
      { name: "description", content: translate("it", "deletePage.app") },
    ],
  }),
  component: DeleteAccountPage,
});

function DeleteAccountPage() {
  const [locale, setLocale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <DeleteAccount locale={locale} onLocale={setLocale} />
    </I18nProvider>
  );
}

function DeleteAccount({ locale, onLocale }: { locale: Locale; onLocale: (l: Locale) => void }) {
  const { t } = useI18n();
  useDocumentTitle(t("meta.deleteAccount"));
  const { token } = Route.useSearch();
  const { signOut } = useAuth();
  const [email, setEmail] = useState("");
  const request = useMutation({ mutationFn: () => phpAuth.requestDeletion(email) });
  const confirm = useMutation({
    mutationFn: (code: string) => phpAuth.confirmDeletion(code),
    onSuccess: () => signOut(),
  });
  const done = confirm.isSuccess;
  const error = request.error ?? confirm.error;
  const title = done
    ? "deletePage.done"
    : token && !confirm.isError
      ? "deletePage.confirmTitle"
      : request.isSuccess
        ? "deletePage.sent"
        : "deletePage.title";
  const text = done
    ? "deletePage.doneText"
    : token && !confirm.isError
      ? "deletePage.confirmText"
      : request.isSuccess
        ? "deletePage.sentText"
        : "deletePage.app";

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-12">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <BackOrHome />
        <LocaleSelect value={locale} onChange={onLocale} />
      </header>
      <div aria-live="polite">
        <h1 className="mt-6 text-[2.9rem] leading-[0.95] break-words">{t(title)}</h1>
        <p className="mt-3 text-lg leading-snug text-accent">{t(text)}</p>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-2xl bg-foreground p-4 font-bold text-background">
          {error.message}
        </p>
      )}

      {done ? null : token ? (
        <div className="mt-6 grid gap-2.5">
          {confirm.isError ? (
            <Link
              to="/elimina-account"
              search={{}}
              onClick={() => confirm.reset()}
              className="btn-main"
            >
              {t("deletePage.send")}
            </Link>
          ) : (
            <button
              type="button"
              disabled={confirm.isPending}
              onClick={() => confirm.mutate(token)}
              className="btn-main bg-destructive text-destructive-foreground"
            >
              {confirm.isPending && <Loader2 className="animate-spin" aria-hidden />}
              {t("deletePage.confirm")}
            </button>
          )}
          <Link to="/" className="btn-line">
            {t("deletePage.keepAccount")}
          </Link>
        </div>
      ) : request.isSuccess ? (
        <div className="mt-5">
          <p className="font-semibold break-words">{email}</p>
          <button
            type="button"
            onClick={() => request.reset()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("deletePage.changeEmail")}
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            request.mutate();
          }}
          className="mt-6 grid gap-3"
        >
          <label className="grid gap-1.5 font-semibold">
            {t("deletePage.email")}
            <span className="field font-normal">
              <input
                type="email"
                required
                autoComplete="email"
                // Chi torna qui per cambiare indirizzo si trova già nel campo.
                autoFocus={email !== ""}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </span>
          </label>
          <button type="submit" disabled={request.isPending} className="btn-main">
            {request.isPending && <Loader2 className="animate-spin" aria-hidden />}
            {t("deletePage.send")}
          </button>
        </form>
      )}

      {!done && (
        <>
          <h2 className="mt-10 text-[1.7rem]">{t("deletePage.whatTitle")}</h2>
          <p className="mt-2 leading-relaxed">{t("deletePage.what")}</p>
          <h2 className="mt-7 text-[1.7rem]">{t("deletePage.keepTitle")}</h2>
          <p className="mt-2 leading-relaxed">{t("deletePage.keep")}</p>
          <p className="mt-7 text-muted-foreground">
            {t("deletePage.help")}{" "}
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="font-semibold text-accent underline underline-offset-4"
            >
              {CONTACT_EMAIL}
            </a>
          </p>
        </>
      )}
    </main>
  );
}
