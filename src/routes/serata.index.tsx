import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { NightAlert, NightPage, OneField } from "@/components/nerdubbio/Night";
import { pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { lastNight, nightApi, NIGHT_CODE } from "@/lib/php/serata-client";

export const Route = createFileRoute("/serata/")({
  ssr: false,
  head: () => ({
    meta: [{ title: pageTitle("serata") }, { name: "robots", content: "noindex,nofollow" }],
  }),
  component: () => (
    <NightPage>
      <Start />
    </NightPage>
  ),
});

function Start() {
  const { t } = useI18n();
  useDocumentTitle(t("meta.serata"));
  const navigate = useNavigate();
  const [wrong, setWrong] = useState(false);
  const last = lastNight()?.code;
  // Il telefono si è chiuso a metà partita: si rientra al proprio posto.
  const { data: room } = useQuery({
    queryKey: ["night", last],
    queryFn: () => nightApi("state", last!),
    enabled: !!last,
    retry: false,
  });

  return (
    <>
      <h1 className="mt-2 text-[2.9rem]">{t("night.title")}</h1>
      <p className="mt-2 text-muted-foreground">{t("night.intro")}</p>
      {room?.me && (
        <Link to="/serata/$code" params={{ code: room.code }} className="btn-line mt-5">
          {t("night.resume", { code: room.code })}
        </Link>
      )}
      <p className="mt-7 text-lg">
        {t("night.step1")}
        <strong className="block font-display text-[2.1rem] leading-tight break-all text-primary">
          {window.location.host}/tv
        </strong>
      </p>
      <p className="mt-5 mb-4 text-lg">{t("night.step2")}</p>
      <OneField
        code
        invalid={wrong}
        label={t("night.code")}
        action={t("night.go")}
        submit={(code) => {
          setWrong(!NIGHT_CODE.test(code));
          if (NIGHT_CODE.test(code)) void navigate({ to: "/serata/$code", params: { code } });
        }}
      />
      <div className="mt-3">{wrong && <NightAlert>{t("night.badCode")}</NightAlert>}</div>
      <p className="mt-5 text-muted-foreground">{t("night.friends")}</p>
    </>
  );
}
