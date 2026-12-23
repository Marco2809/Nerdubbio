import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "../components/ui/sonner";
import { AuthProvider } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { translate } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { CardPair } from "@/components/nerdubbio/Cards";
import { Wordmark } from "@/components/nerdubbio/Wordmark";

const av = BRAND.assetVer;

/** Fuori dalle pagine non c'è un I18nProvider: la lingua si legge dal dispositivo. */
function StrayPage({ title, text, onRetry }: { title: string; text: string; onRetry?: () => void }) {
  const [locale] = useGuestLocale();
  return (
    <main className="px-safe pt-safe mx-auto flex min-h-dvh max-w-md flex-col pb-10">
      <Wordmark withIcon lang={locale} className="min-h-11" />
      <CardPair />
      <h1 className="text-[3.1rem] leading-[0.95]">{translate(locale, title)}</h1>
      <p className="mt-2 mb-6 text-lg text-accent">{translate(locale, text)}</p>
      <div className="grid gap-2.5">
        {onRetry && (
          <button type="button" onClick={onRetry} className="btn-main">
            {translate(locale, "common.tryAgain")}
          </button>
        )}
        <a href="/" className={onRetry ? "btn-line" : "btn-main"}>
          {translate(locale, "common.goHome")}
        </a>
      </div>
    </main>
  );
}

function NotFoundComponent() {
  return <StrayPage title="common.pageMissing" text="common.pageMissingHint" />;
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  useEffect(() => {
    console.error(error);
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <StrayPage
      title="common.pageBroken"
      text="common.pageBrokenHint"
      onRetry={() => {
        void router.invalidate();
        reset();
      }}
    />
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: translate("it", "landing.metaTitle") },
      { name: "description", content: translate("it", "landing.lede") },
      { name: "author", content: "Nerdubbio" },
      { name: "theme-color", content: "#1b1230" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "Nerdubbio" },
      { property: "og:title", content: translate("it", "landing.h1") },
      { property: "og:description", content: translate("it", "landing.lede") },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/png", sizes: "32x32", href: `/favicon.png?v=${av}` },
      { rel: "icon", type: "image/png", sizes: "192x192", href: `/icon-192.png?v=${av}` },
      { rel: "icon", type: "image/svg+xml", href: `/favicon.svg?v=${av}` },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", sizes: "180x180", href: `/apple-touch-icon.png?v=${av}` },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:wght@800&family=Sofia+Sans:wght@400..800&display=swap" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="it" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>
  );
}

