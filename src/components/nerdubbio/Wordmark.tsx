import { useContext } from "react";
import { I18nContext, translate, normalizeLocale, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BrandIcon } from "./BrandIcon";

type Props = {
  lang?: Locale;
  className?: string;
  withIcon?: boolean;
};

export function Wordmark({ lang, className, withIcon = false }: Props) {
  const i18n = useContext(I18nContext);
  const label =
    lang != null ? translate(normalizeLocale(lang), "brand.name") : i18n.t("brand.name");

  return (
    <span
      className={cn(
        "inline-flex select-none items-center gap-2 font-display text-[1.7rem] font-extrabold leading-none",
        className,
      )}
    >
      {withIcon && <BrandIcon className="size-[1.12em] shrink-0" />}
      {label}
    </span>
  );
}
