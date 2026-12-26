import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { auth as phpAuth } from "@/lib/php/client";
import { z } from "zod";
import { I18nProvider, useDocumentTitle, useI18n, pageTitle } from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { Wordmark } from "@/components/nerdubbio/Wordmark";

const searchSchema = z.object({
  token: z.string().optional(),
});

export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [{ title: pageTitle("resetPassword") }] }),
  validateSearch: searchSchema,
  component: ResetPasswordPageWrapper,
});

function ResetPasswordPageWrapper() {
  const [locale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <ResetPasswordPage />
    </I18nProvider>
  );
}

function ResetPasswordPage() {
  const { t } = useI18n();
  useDocumentTitle(t("meta.resetPassword"));
  const navigate = useNavigate();
  const { token } = Route.useSearch();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      toast.error(t("resetPassword.invalidLink"), {
        description: t("resetPassword.invalidLinkHint"),
      });
      return;
    }
    if (password !== confirm) {
      toast.error(t("resetPassword.mismatch"));
      return;
    }
    if (password.length < 8) {
      toast.error(t("resetPassword.minLength"));
      return;
    }
    setLoading(true);
    try {
      await phpAuth.resetPassword(token, password);
      toast.success(t("resetPassword.updated"));
      navigate({ to: "/app" });
    } catch (err) {
      toast.error(t("common.error"), {
        description: err instanceof Error ? err.message : t("common.retry"),
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-10">
      <Link to="/" className="inline-flex min-h-11 items-center">
        <Wordmark withIcon />
      </Link>
      <h1 className="mt-6 text-[3.1rem] leading-[0.95]">
        {t(token ? "resetPassword.title" : "resetPassword.invalidLink")}
      </h1>
      <p className="mt-2 mb-5 text-accent">
        {t(token ? "resetPassword.subtitle" : "resetPassword.invalidLinkHint")}
      </p>

      {!token ? (
        <Link to="/auth" className="btn-main">
          {t("resetPassword.login")}
        </Link>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-3">
          <PasswordField
            label={t("resetPassword.newPassword")}
            value={password}
            onChange={setPassword}
          />
          <PasswordField
            label={t("resetPassword.confirmPassword")}
            value={confirm}
            onChange={setConfirm}
          />
          <button type="submit" disabled={loading} className="btn-main mt-1">
            {loading && <Loader2 className="animate-spin" aria-hidden />}
            {t("resetPassword.submit")}
          </button>
        </form>
      )}
    </main>
  );
}

function PasswordField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5 font-semibold">
      {label}
      <span className="field font-normal">
        <input
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
    </label>
  );
}
