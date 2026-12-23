import { Bell, Check, CircleAlert, Loader2 } from "lucide-react";

export type ToastVariant =
  | "default"
  | "success"
  | "error"
  | "info"
  | "warning"
  | "loading"
  | "reward";

const ICONS = {
  default: null,
  success: Check,
  error: CircleAlert,
  info: Bell,
  warning: CircleAlert,
  loading: Loader2,
  reward: Check,
} as const;

/** Icona dell'avviso: dice com'è andata, non fa da marchio. */
export function ToastBrandIcon({ variant = "default" }: { variant?: ToastVariant }) {
  const Icon = ICONS[variant];
  return Icon ? (
    <Icon className={`size-5 ${variant === "loading" ? "animate-spin" : ""}`} aria-hidden />
  ) : null;
}
