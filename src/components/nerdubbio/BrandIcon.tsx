import { cn } from "@/lib/utils";

type Props = {
  className?: string;
  /** Tenuta per compatibilità: il segno è già compatto. */
  compact?: boolean;
};

const point = (radius: number, degrees: number) =>
  [Math.cos, Math.sin].map((f) => (50 + radius * f((degrees * Math.PI) / 180)).toFixed(1)).join(" ");
const FACES = [0, 120, 240];
export const D20_FACE = `M${FACES.map((a) => point(27, a)).join("L")}Z`;
export const D20_EDGES =
  `M${[0, 60, 120, 180, 240, 300].map((a) => point(45, a)).join("L")}Z` +
  FACES.flatMap((a) => [a - 60, a, a + 60].map((b) => `M${point(27, a)}L${point(45, b)}`)).join("");

/** Il segno: un d20 visto di fronte, con la faccia centrale che è un «play». */
export function BrandIcon({ className }: Props) {
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.6"
      strokeLinejoin="round"
      strokeLinecap="round"
      className={cn("aspect-square text-primary", className)}
    >
      <path d={D20_EDGES} />
      <path d={D20_FACE} fill="currentColor" />
    </svg>
  );
}
