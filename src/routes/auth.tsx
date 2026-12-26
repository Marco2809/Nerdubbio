import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { GoogleSignInButton } from "@/components/GoogleSignInButton";
import { CardPair } from "@/components/nerdubbio/Cards";
import { Wordmark } from "@/components/nerdubbio/Wordmark";
import { useAuth } from "@/lib/auth";
import { I18nProvider, pageTitle, translate, useDocumentTitle, useI18n } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { auth as phpAuth } from "@/lib/php/client";

const searchSchema = z.object({
  redirect: z.string().optional(),
  mode: z.enum(["login", "signup"]).optional().catch(undefined),
});

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: pageTitle("auth") },
      { name: "description", content: translate("it", "meta.authDesc") },
    ],
  }),
  validateSearch: searchSchema,
  component: AuthPage,
});

function AuthPage() {
  const [locale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <AuthForm />
    </I18nProvider>
  );
}

function safeRedirect(input: string | undefined): string {
  if (!input) return "/app";
  try {
    if (input.startsWith("/") && !input.startsWith("//")) return input;
    const u = new URL(input, window.location.origin);
    if (u.origin === window.location.origin) return u.pathname + u.search + u.hash;
  } catch {
    /* indirizzo non valido: si va alla pagina iniziale */
  }
  return "/app";
}

// Chi apre i termini a metà iscrizione ritrova nome ed email. La password non si conserva mai.
const DRAFT_KEY = "nb_auth_draft";

type Notice = { kind: "error" | "info"; title: string; text?: string };

function AuthForm() {
  const { t } = useI18n();
  useDocumentTitle(t("meta.auth"));
  const navigate = useNavigate();
  const { redirect, mode: asked } = Route.useSearch();
  const { user, loading: authLoading, signIn, signUp } = useAuth();
  const signup = asked === "signup";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "{}") as Record<
        string,
        unknown
      >;
      sessionStorage.removeItem(DRAFT_KEY);
      if (typeof draft.name === "string") setName(draft.name);
      if (typeof draft.email === "string") setEmail(draft.email);
    } catch {
      /* memoria del browser non disponibile: il modulo parte vuoto */
    }
  }, []);
  const keepDraft = () => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ name, email }));
    } catch {
      /* come sopra */
    }
  };
  useEffect(() => {
    // Con le graffe: nei browser recenti scrollIntoView restituisce una Promise, che React prenderebbe per la pulizia.
    noticeRef.current?.scrollIntoView({ block: "center" });
  }, [notice]);
  const redirectTo = safeRedirect(redirect);
  const enter = useCallback(
    () => void navigate({ to: redirectTo, replace: true }),
    [navigate, redirectTo],
  );

  useEffect(() => {
    if (!authLoading && user) enter();
  }, [authLoading, user, enter]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (signup && !name.trim()) {
      setNotice({ kind: "error", title: t("apiErrors.invalid_name") });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { error } = signup
        ? await signUp(email, password, name.trim())
        : await signIn(email, password);
      if (error) setNotice({ kind: "error", title: t("auth.oops"), text: error });
      else enter();
    } catch (err) {
      setNotice({
        kind: "error",
        title: t("auth.oops"),
        text: err instanceof Error ? err.message : t("auth.retry"),
      });
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    if (!email) {
      setNotice({ kind: "error", title: t("auth.enterEmail") });
      return;
    }
    try {
      await phpAuth.forgotPassword(email);
      setNotice({ kind: "info", title: t("auth.checkEmail"), text: t("auth.resetSent") });
    } catch (err) {
      setNotice({
        kind: "error",
        title: t("auth.oops"),
        text: err instanceof Error ? err.message : t("auth.retry"),
      });
    }
  };

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md overflow-x-clip pb-10">
      <Link to="/" className="inline-flex min-h-11 items-center">
        <Wordmark withIcon />
      </Link>
      <CardPair small={signup} />
      <h1 className="text-[3.1rem] leading-[0.95]">
        {t(signup ? "auth.titleSignup" : "auth.titleLogin")}
      </h1>
      <p className="mt-2 mb-5 text-accent">
        {t(signup ? "auth.subtitleSignup" : "auth.subtitleLogin")}
      </p>

      <GoogleSignInButton onSuccess={enter} />
      <Agreement onLeave={keepDraft} />

      <form onSubmit={(e) => void submit(e)} className="mt-4 grid gap-3">
        {signup && (
          <label className="grid gap-1.5 font-semibold">
            <span className="flex flex-wrap justify-between gap-x-3">
              {t("auth.name")}
              <span className="font-normal text-muted-foreground">{t("auth.nameHint")}</span>
            </span>
            <span className="field font-normal">
              <input
                type="text"
                required
                maxLength={40}
                autoComplete="nickname"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </span>
          </label>
        )}
        <label className="grid gap-1.5 font-semibold">
          {t("auth.email")}
          <span className="field font-normal">
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </span>
        </label>
        <label className="grid gap-1.5 font-semibold">
          <span className="flex flex-wrap justify-between gap-x-3">
            {t("auth.password")}
            {signup && (
              <span className="font-normal text-muted-foreground">{t("auth.passwordHint")}</span>
            )}
          </span>
          <span className="field font-normal">
            <input
              type="password"
              required
              minLength={signup ? 8 : undefined}
              autoComplete={signup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </span>
        </label>
        {notice && (
          <div
            ref={noticeRef}
            role={notice.kind === "error" ? "alert" : "status"}
            className="rounded-2xl bg-foreground p-4 text-background"
          >
            <p className="font-bold">{notice.title}</p>
            {notice.text && <p>{notice.text}</p>}
          </div>
        )}
        <button type="submit" disabled={busy || authLoading} className="btn-main mt-1">
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {t(signup ? "auth.signUp" : "auth.signIn")}
        </button>
      </form>

      <Link
        to="/auth"
        search={{ redirect, mode: signup ? undefined : "signup" }}
        replace
        onClick={() => setNotice(null)}
        className="btn-line mt-2.5"
      >
        {t(signup ? "auth.hasAccount" : "auth.noAccount")}
      </Link>
      {!signup && (
        <button
          type="button"
          onClick={() => void forgot()}
          className="mt-2 min-h-11 w-full font-semibold text-accent"
        >
          {t("auth.forgotPassword")}
        </button>
      )}
    </main>
  );
}

/** Vale per la registrazione e per il primo accesso con Google, che crea l'account da solo. */
function Agreement({ onLeave }: { onLeave: () => void }) {
  const { t } = useI18n();
  const links = {
    terms: ["/termini", "safety.termsLink"],
    privacy: ["/privacy", "safety.privacyLink"],
  } as const;
  const parts = t("safety.agree", { terms: "|terms|", privacy: "|privacy|" }).split("|");
  return (
    <p className="mt-3 text-[0.9375rem] leading-snug text-muted-foreground">
      {parts.map((part) => {
        if (part !== "terms" && part !== "privacy") return part;
        const [to, label] = links[part];
        return (
          <Link
            key={part}
            to={to}
            onClick={onLeave}
            className="font-semibold text-accent underline underline-offset-4"
          >
            {t(label)}
          </Link>
        );
      })}
    </p>
  );
}
