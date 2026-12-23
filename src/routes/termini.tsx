import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { LegalPage } from "@/components/nerdubbio/LegalPage";
import { pageTitle, translate } from "@/lib/i18n";

export const Route = createFileRoute("/termini")({
  validateSearch: z.object({ lang: z.string().optional().catch(undefined) }),
  head: () => ({
    meta: [
      { title: pageTitle("terms") },
      { name: "description", content: translate("it", "safety.terms") },
    ],
  }),
  component: function Page() {
    return <LegalPage doc="terms" lang={Route.useSearch().lang} />;
  },
});
