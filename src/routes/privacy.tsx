import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { LegalPage } from "@/components/nerdubbio/LegalPage";
import { pageTitle, translate } from "@/lib/i18n";

export const Route = createFileRoute("/privacy")({
  validateSearch: z.object({ lang: z.string().optional().catch(undefined) }),
  head: () => ({
    meta: [
      { title: pageTitle("privacy") },
      { name: "description", content: translate("it", "safety.privacy") },
    ],
  }),
  component: function Page() {
    return <LegalPage doc="privacy" lang={Route.useSearch().lang} />;
  },
});
