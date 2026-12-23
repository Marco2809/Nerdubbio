import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { D20_EDGES, D20_FACE } from "./BrandIcon";

const TICKS = 22;

/** Il dado da venti: gira, rallenta e si ferma sul numero deciso prima del lancio. */
export function D20Roll({
  rolling,
  value,
  onSettled,
  className,
}: {
  rolling: boolean;
  /** Numero finale, da 1 a 20. */
  value: number;
  onSettled: () => void;
  className?: string;
}) {
  const [display, setDisplay] = useState(20);
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });

  useEffect(() => {
    if (!rolling) return;
    let tick = 0;
    let timer: ReturnType<typeof setTimeout>;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const step = () => {
      tick += 1;
      if (calm || tick >= TICKS) {
        setDisplay(value);
        timer = setTimeout(() => settled.current(), calm ? 0 : 500);
        return;
      }
      setDisplay(Math.floor(Math.random() * 20) + 1);
      timer = setTimeout(step, 50 + tick * 8);
    };
    timer = setTimeout(step, 50);
    return () => clearTimeout(timer);
  }, [rolling, value]);

  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      strokeLinejoin="round"
      strokeLinecap="round"
      className={cn(
        "size-40 text-primary",
        rolling && "animate-[d20-wobble_0.45s_ease-in-out_infinite]",
        className,
      )}
    >
      <g transform="rotate(-90 50 50)" fill="var(--electric)" stroke="currentColor" strokeWidth="2">
        <path d={D20_EDGES} />
        <path d={D20_FACE} fill="var(--background)" />
      </g>
      <text
        x="50"
        y="60"
        textAnchor="middle"
        fill="currentColor"
        fontSize="24"
        fontWeight="800"
        fontFamily="var(--font-display)"
      >
        {display}
      </text>
    </svg>
  );
}
