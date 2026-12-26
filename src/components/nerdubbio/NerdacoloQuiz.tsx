import { useEffect, useRef, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import type {
  NerdacoloMode,
  NerdacoloQuestion,
  NerdacoloSessionState,
} from "@/lib/recommendation/nerdacolo-types";
import { BackButton } from "./AppShell";
import { CardDeck } from "./Cards";
import "./tonight.css";

type Answer = { id: string; label: string; note?: string };

/** Una domanda sopra il mazzo: il mazzo resta fermo, cambiano numero e testo. */
function DeckQuestion({
  title,
  subtitle,
  step,
  count,
  answers,
  onAnswer,
  onBack,
}: {
  title: string;
  subtitle?: string;
  step: number;
  count?: number;
  answers: Answer[];
  onAnswer: (id: string) => void;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  // La risposta appena toccata sparisce: il fuoco passa alla domanda nuova.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <div>
      <div className="mb-2 flex min-h-11 items-center justify-between gap-3">
        {onBack ? <BackButton onClick={onBack} /> : <span />}
        <span className="text-muted-foreground">{t("dubbio.questionOf", { n: step })}</span>
      </div>
      <div className="bleed">
        <CardDeck count={count} />
      </div>
      <p aria-live="polite" className="relative min-h-6 text-center text-muted-foreground">
        {count != null && t(count === 1 ? "dubbio.cardLeft" : "dubbio.cardsLeft", { n: count })}
      </p>
      <h1
        ref={heading}
        tabIndex={-1}
        className="mb-4 mt-4 text-[2.9rem] leading-[0.95] break-words outline-none"
      >
        {title}
      </h1>
      {subtitle && <p className="-mt-2 mb-4 text-muted-foreground">{subtitle}</p>}
      <div className="grid gap-2.5">
        {answers.map((a) => (
          <button key={a.id} type="button" className="answer" onClick={() => onAnswer(a.id)}>
            {a.label}
            {a.note && <small>{a.note}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NerdacoloQuizView({
  question,
  session,
  onAnswer,
  onBack,
}: {
  question: NerdacoloQuestion;
  session?: NerdacoloSessionState;
  /** Non più mostrata: resta nelle props per la demo mobile. */
  oracleLine?: string;
  onAnswer: (answerId: string) => void;
  onBack: () => void;
}) {
  return (
    <DeckQuestion
      title={question.text}
      subtitle={question.subtitle}
      step={(session?.questionCount ?? 0) + 2}
      count={session?.candidates.length}
      answers={question.options}
      onAnswer={onAnswer}
      onBack={onBack}
    />
  );
}

export function NerdacoloModePicker({
  onSelect,
  onBack,
  seedType,
  title,
  children,
}: {
  onSelect: (mode: NerdacoloMode) => void;
  onBack?: () => void;
  seedType?: "tv" | "movie";
  title?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const modes: { id: NerdacoloMode; label: string }[] = [
    { id: "movie", label: t("dubbio.modeMovie") },
    { id: "tv", label: t("dubbio.modeTv") },
    { id: "surprise", label: t("dubbio.modeSurprise") },
  ];
  return (
    <>
      <DeckQuestion
        title={title ?? t("dubbio.whatTonight")}
        step={1}
        answers={modes.filter((m) => !seedType || m.id === seedType)}
        onAnswer={(id) => {
          const mode = modes.find((m) => m.id === id);
          if (mode) onSelect(mode.id);
        }}
        onBack={onBack}
      />
      {children}
    </>
  );
}
