import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { CardFan } from "@/components/nerdubbio/Cards";
import { LocaleSelect } from "@/components/nerdubbio/LocaleSelect";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { Wordmark } from "@/components/nerdubbio/Wordmark";
import { useAuth } from "@/lib/auth";
import { I18nProvider, translate, useI18n, type Locale } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: translate("it", "landing.metaTitle") },
      { name: "description", content: translate("it", "landing.lede") },
      { property: "og:title", content: translate("it", "landing.h1") },
      { property: "og:description", content: translate("it", "landing.lede") },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  const [locale, setLocale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <Landing locale={locale} onLocale={setLocale} />
    </I18nProvider>
  );
}

const FEATURES = [
  ["landing.featureQuestTitle", "landing.featureQuestDesc"],
  ["landing.featureXpTitle", "landing.featureXpDesc"],
  ["landing.featureLoadoutTitle", "landing.featureLoadoutDesc"],
] as const;

function Landing({ locale, onLocale }: { locale: Locale; onLocale: (locale: Locale) => void }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user) void navigate({ to: "/app", replace: true });
  }, [loading, user, navigate]);

  return (
    <div className="px-safe pt-safe mx-auto max-w-md overflow-x-clip pb-10 lg:max-w-5xl">
      <main>
        <section className="flex min-h-[calc(100dvh-2rem)] flex-col lg:min-h-[44rem]">
          <header className="flex min-h-11 items-center justify-between gap-3">
            <Wordmark withIcon />
            <LocaleSelect value={locale} onChange={onLocale} />
          </header>
          <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2 lg:items-center lg:gap-16">
            <CardFan className="landing-fan lg:order-2" />
            <div className="flex flex-1 flex-col lg:flex-none">
              <h1 className="relative z-1 text-[3.9rem] leading-[0.95] lg:text-[6rem]">
                {t("landing.h1")}
              </h1>
              <p className="mt-3 text-lg leading-snug text-accent">{t("landing.lede")}</p>
              <div className="mt-auto grid gap-2.5 pt-6 lg:mt-0 lg:max-w-sm">
                <Link to="/auth" search={{ mode: "signup" }} className="btn-main">
                  {t("landing.start")}
                </Link>
                <Link to="/auth" className="btn-line">
                  {t("landing.signIn")}
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-16 grid gap-9 lg:grid-cols-3">
          {FEATURES.map(([title, text]) => (
            <article key={title}>
              <h2 className="text-[2.2rem]">{t(title)}</h2>
              <p className="mt-2 leading-relaxed text-accent">{t(text)}</p>
            </article>
          ))}
        </section>

        <Link to="/da-tvtime" className="answer mt-12">
          <span>
            {t("landing.migrate")}
            <span className="mt-0.5 block text-base font-normal text-accent">
              {t("landing.migrateCta")}
            </span>
          </span>
        </Link>
      </main>
      <footer className="mt-12 space-y-4 text-center text-[0.9375rem] text-muted-foreground">
        <p>{t("landing.footer")}</p>
        <nav className="flex flex-wrap justify-center gap-x-6">
          {(
            [
              ["/privacy", "meta.privacy"],
              ["/termini", "meta.terms"],
              ["/elimina-account", "meta.deleteAccount"],
            ] as const
          ).map(([to, label]) => (
            <Link
              key={to}
              to={to}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {t(label)}
            </Link>
          ))}
        </nav>
        <TmdbAttribution compact />
      </footer>
    </div>
  );
}
