import { Link, useNavigate } from "@tanstack/react-router";
import { BackOrHome } from "@/components/nerdubbio/BackOrHome";
import { LocaleSelect } from "@/components/nerdubbio/LocaleSelect";
import {
  I18nProvider,
  localeToBcp47,
  normalizeLocale,
  useDocumentTitle,
  useI18n,
  type Locale,
} from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { CONTACT_EMAIL, LEGAL, LEGAL_UPDATED, type LegalDoc } from "@/lib/legal";

/** Informativa e termini: pubblici, leggibili senza account e in cinque lingue. */
export function LegalPage({ doc, lang }: { doc: LegalDoc; lang?: string }) {
  const [guest, choose] = useGuestLocale();
  // `?lang=` serve ai link nelle schede degli store: vale finché non si sceglie un'altra lingua.
  const locale = lang ? normalizeLocale(lang) : guest;
  const navigate = useNavigate();
  const onLocale = (next: Locale) => {
    choose(next);
    if (lang) void navigate({ to: doc === "privacy" ? "/privacy" : "/termini", replace: true });
  };
  return (
    <I18nProvider locale={locale}>
      <Legal doc={doc} onLocale={onLocale} />
    </I18nProvider>
  );
}

function Legal({ doc, onLocale }: { doc: LegalDoc; onLocale: (locale: Locale) => void }) {
  const { t, locale } = useI18n();
  useDocumentTitle(t(`meta.${doc}`));
  const other = doc === "privacy" ? "terms" : "privacy";
  const updated = new Date(`${LEGAL_UPDATED}T12:00:00Z`).toLocaleDateString(localeToBcp47(locale), {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (
    <main lang={locale} className="px-safe pt-safe mx-auto min-h-dvh max-w-2xl pb-14">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <BackOrHome />
        <LocaleSelect value={locale} onChange={onLocale} />
      </header>
      <h1 className="mt-6 text-[2.9rem] leading-[0.95] break-words">{t(`safety.${doc}`)}</h1>
      <p className="mt-2 text-muted-foreground">{t("safety.updated", { date: updated })}</p>
      {LEGAL[locale][doc].map(([title, paragraphs, list]) => (
        <section key={title} className="mt-8">
          <h2 className="text-[1.7rem] leading-tight">{title}</h2>
          {paragraphs.map((p) => (
            <p key={p} className="mt-2 leading-relaxed break-words">
              <WithEmail text={p} />
            </p>
          ))}
          {list && (
            <ul className="mt-2 list-disc space-y-2 pl-5 leading-relaxed marker:text-primary">
              {list.map((item) => (
                <li key={item}>
                  <WithEmail text={item} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <nav className="entries mt-10">
        <Link to={other === "privacy" ? "/privacy" : "/termini"}>{t(`safety.${other}`)}</Link>
        <Link to="/elimina-account">{t("deletePage.title")}</Link>
      </nav>
    </main>
  );
}

function WithEmail({ text }: { text: string }) {
  const [before, after] = text.split("{{email}}");
  if (after === undefined) return text;
  return (
    <>
      {before}
      <a
        href={`mailto:${CONTACT_EMAIL}`}
        className="font-semibold text-accent underline underline-offset-4"
      >
        {CONTACT_EMAIL}
      </a>
      {after}
    </>
  );
}
