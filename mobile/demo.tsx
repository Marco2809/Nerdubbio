import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, Users } from "lucide-react";
import { Tonight, Spotlight } from "@/components/nerdubbio/Tonight";
import { DuoBallot, DuoHost, DuoResult, DuoTitle } from "@/components/nerdubbio/Duo";
import { duoPool, duoCards, offlineMatches, type DuoCard } from "@/lib/recommendation/duo";
import { BrandIcon } from "@/components/nerdubbio/BrandIcon";
import { NerdacoloModePicker, NerdacoloQuizView } from "@/components/nerdubbio/NerdacoloQuiz";
import { CATALOG, type CatalogItem } from "@/lib/mock-catalog";
import {
  answerQuestion,
  generateFinalRecommendation,
  rememberPick,
  startNerdacoloSession,
} from "@/lib/recommendation/nerdacoloEngine";
import type {
  NerdacoloMode,
  NerdacoloQuestion,
  NerdacoloSessionState,
  NerdacoloUserContext,
} from "@/lib/recommendation/nerdacolo-types";
import "@/styles.css";
import "./demo.css";

// Titoli inventati per poter provare anche il limite dei 90 minuti offline.
const shorts: CatalogItem[] = [
  { title: "L'ultimo tram per Marte", genres: ["Comedy", "Sci-Fi"], moods: ["funny", "cozy"],
    overview: "Una controllora scopre che la corsa di mezzanotte ha una fermata in più." },
  { title: "Intervallo di mezzanotte", genres: ["Horror"], moods: ["dark"],
    overview: "Un proiezionista ritrova la propria sala deserta in una pellicola mai girata." },
  { title: "Fuga dal binario tre", genres: ["Action", "Mystery"], moods: ["action", "fast-paced"],
    overview: "Una corriera ha un solo viaggio per scoprire chi ha scambiato il suo pacco." },
  { title: "Due posti in prima fila", genres: ["Comedy"], moods: ["funny"],
    overview: "Due rivali devono salvare la prima del teatro di quartiere." },
].map((item, i) => ({
  ...item, moods: item.moods as CatalogItem["moods"], id: "demo-" + i, tmdb_id: -(i + 1),
  type: "movie", year: 2026, runtimeMin: 84 + 2 * i, rating: 7, popularity: 50, poster: "",
}));

type Step = { session: NerdacoloSessionState; question: NerdacoloQuestion | null };
const profile: NerdacoloUserContext = {
  userId: "demo", language: "it", country: "IT", seenIds: [], dismissedIds: [],
  watchlistIds: [], favoriteGenres: [], excludedGenres: [], moodProfile: [], highlyRatedIds: [],
};

const catalog = [...shorts, ...CATALOG];

export function Demo() {
  const [page, setPage] = useState<"home" | "solo" | "duo">("home");
  const [feature, setFeature] = useState<CatalogItem | null>(null);
  function go(next: typeof page) {
    setPage(next);
    setFeature(null);
    window.scrollTo(0, 0);
  }
  return (
    <main className="demo px-safe pt-safe">
      <header>
        <button onClick={() => go("home")} className="flex items-center gap-2">
          {page !== "home" || feature ? <ArrowLeft size={18} /> : null}
          <strong>Nerdubbio</strong>
        </button>
        <span>Demo offline</span>
      </header>
      {page === "duo" ? <OfflineDuo /> : page === "solo" ? <Solo /> :
        feature ? <>
          <DuoTitle card={{ key: feature.type + "-" + feature.tmdb_id, title: feature.title,
            year: feature.year, minutes: feature.runtimeMin, overview: feature.overview, services: [] }} />
          <button className="duo-action mt-4" onClick={() => go("home")}>Torna alla home</button>
        </> : <>
          <Tonight demo solo={() => go("solo")} duo={() => go("duo")} />
          <Spotlight label="In primo piano" items={catalog} open={item => { setFeature(item); window.scrollTo(0, 0); }} />
        </>}
      <footer>Catalogo dimostrativo con alcuni titoli inventati. La disponibilità in streaming non è verificata.</footer>
    </main>
  );
}

function OfflineDuo() {
  const [round, setRound] = useState<{ cards: DuoCard[]; votes: number[] } | null>(null);
  const [guest, setGuest] = useState(false);
  const [matches, setMatches] = useState<number[] | null>(null);
  return (
    <>
      <h1 className="mb-3 text-[2.9rem]">Scegliamo in due</h1>
      {!round ? <DuoHost demo
        load={async filter => {
          const session = duoPool(catalog, profile, filter);
          return session ? duoCards(session, true) : [];
        }}
        submit={async (cards, votes) => setRound({ cards, votes })}
      /> : !guest ? (
        <div className="glass space-y-4 rounded-3xl p-6 text-center">
          <Users className="mx-auto size-12 text-accent" />
          <h2 className="text-xl font-bold">Passa il telefono</h2>
          <p>Le tue scelte sono nascoste. Ora tocca all’altra persona.</p>
          <button className="duo-action" onClick={() => setGuest(true)}>Sono il secondo votante</button>
        </div>
      ) : matches ? (
        <>
          <DuoResult cards={round.cards} matches={matches} />
          <button className="duo-action mt-5" onClick={() => {
            setRound(null); setGuest(false); setMatches(null); window.scrollTo(0, 0);
          }}>Nuova serata</button>
        </>
      ) : (
        <DuoBallot cards={round.cards} label="Scopri il verdetto" submit={async choices => {
          const result = offlineMatches(round.votes, choices);
          if (result.length) rememberPick("demo", round.cards[result[0]].key);
          setMatches(result);
        }} />
      )}
    </>
  );
}

function Solo() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState(false);
  const step = steps.at(-1);
  const result = step && !step.question ? generateFinalRecommendation(step.session) : null;
  const pick = result?.mainRecommendation;

  function show(next: Step[]) {
    setError(false);
    setSteps(next);
    window.scrollTo(0, 0);
    const last = next.at(-1);
    if (last && !last.question) {
      rememberPick("demo", generateFinalRecommendation(last.session).mainRecommendation.mediaKey);
    }
  }

  function start(mode: NerdacoloMode) {
    const { sessionState, firstQuestion } = startNerdacoloSession({
      mode, userProfile: profile, catalogPool: catalog,
    });
    show([{ session: sessionState, question: firstQuestion }]);
  }

  function answer(id: string) {
    if (!step?.question) return;
    const r = answerQuestion(step.session, step.question.id, id);
    if (!r.updatedSessionState.candidates.length) {
      setError(true);
      window.scrollTo(0, 0);
      return;
    }
    show([...steps, { session: r.updatedSessionState, question: r.nextQuestion }]);
  }

  return (
    <>
      {!step ? (
        <section className="intro">
          <NerdacoloModePicker onSelect={start} />
        </section>
      ) : step.question ? (
        <>
          {error && <p role="alert">Nessun titolo di esempio rispetta questa combinazione. Prova un’altra risposta o torna indietro.</p>}
          <NerdacoloQuizView
            session={step.session}
            question={step.question}
            onAnswer={answer}
            onBack={() => show(steps.slice(0, -1))}
          />
        </>
      ) : pick && result ? (
        <section className="verdict">
          <BrandIcon className="mx-auto h-24 w-24" />
          <small>{pick.mediaType === "movie" ? "Film" : "Serie"} · {pick.releaseYear}</small>
          <h1>{pick.title}</h1>
          <strong>{pick.genres.join(" · ")}</strong>
          <p>{pick.overview}</p>
          <p>{result.commitmentLabel}</p>
          {step.session.candidates.length > 1 && (
            <button className="bg-hero" onClick={() => {
              const candidates = step.session.candidates.filter(c => c.mediaKey !== pick.mediaKey);
              show([...steps.slice(0, -1), { session: { ...step.session, candidates }, question: null }]);
            }}>Un altro titolo</button>
          )}
          <button className="glass" onClick={() => show(steps.slice(0, -1))}>Cambia risposta</button>
          <button onClick={() => show([])}>Ricomincia</button>
        </section>
      ) : null}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Demo />);
