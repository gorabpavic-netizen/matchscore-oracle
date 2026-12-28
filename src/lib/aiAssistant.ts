import { useCallback, useEffect, useState } from "react";
import { calculatePrediction, removeMargin, type Odds, type Prediction } from "./calculationEngine";
import { shinProbabilities } from "./marketSharpness";
import { rankFixturesForTicket, topTicketPicks, verifiedEvSummary } from "./ticketPicks";
import type { Fixture } from "./appData";
import { bestOdds, bookLine } from "./bookmakers";

export type AiProvider = "gemini" | "openrouter" | "groq";
export type AiSettings = {
  provider: AiProvider;
  key: string;
  model: string;
  /** Lets the model search the web for kick-off times, line-ups and news. */
  web: boolean;
  /** Keep the key after the tab closes. Off: it lasts for this tab only. */
  remember: boolean;
  /** Switched on after a successful test. */
  active: boolean;
  /** A free Groq key the chat switches to when OpenRouter's free limit is used up. */
  groqKey: string;
  /** A free Tavily key (tvly-…) that lets every provider search the internet. */
  searchKey: string;
};
export type ChatMessage = {
  role: "user" | "assistant";
  text: string;
  sources?: Source[];
  /** Set when another provider or model answered than the one picked in Settings. */
  via?: string;
};
export type Source = { title: string; url: string };
export type AiProblem =
  "" | "key" | "quota" | "credits" | "model" | "blocked" | "offline" | "empty";

export const DEFAULT_MODELS: Record<AiProvider, string> = {
  gemini: "gemini-helium",
  openrouter: "google/gemini-helium",
  groq: "openai/gpt-oss-120b",
};
export const PROVIDER_NAMES: Record<AiProvider, string> = {
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  groq: "Groq",
};
export const KEY_PAGES: Record<AiProvider, string> = {
  gemini: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/settings/keys",
  groq: "https://console.groq.com/keys",
};
export const DEFAULT_AI: AiSettings = {
  provider: "gemini",
  key: "",
  model: DEFAULT_MODELS.gemini,
  web: true,
  remember: false,
  active: false,
  groqKey: "",
  searchKey: "",
};
export const SEARCH_KEY_PAGE = "https://app.tavily.com/home";
export const TIMEZONE = "Europe/Zagreb";
const SETTINGS_KEY = "scoreoracle-ai-settings";
const KEY_KEY = "scoreoracle-ai-key";
const GROQ_KEY = "scoreoracle-ai-groq-key";
const SEARCH_KEY = "scoreoracle-ai-search-key";
const CHAT_KEY = "scoreoracle-ai-chat";
export const MAX_HISTORY = 20;
export const MAX_MESSAGE = 4000;

export function readAiSettings(): AiSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<AiSettings>;
    const provider: AiProvider =
      saved.provider === "openrouter" || saved.provider === "groq" ? saved.provider : "gemini";
    const remember = saved.remember === true;
    const store = remember ? localStorage : sessionStorage;
    const key = store.getItem(KEY_KEY) ?? "";
    const groqKey = store.getItem(GROQ_KEY) ?? "";
    const searchKey = store.getItem(SEARCH_KEY) ?? "";
    return {
      provider,
      key,
      model:
        typeof saved.model === "string" && saved.model ? saved.model : DEFAULT_MODELS[provider],
      web: saved.web !== false,
      remember,
      active: saved.active === true && Boolean(key),
      groqKey,
      searchKey,
    };
  } catch {
    return DEFAULT_AI;
  }
}

function writeAiSettings(s: AiSettings) {
  try {
    const { key, groqKey, searchKey, ...rest } = s;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(rest));
    // Keys live in one place only: this tab, or this device when asked to remember them.
    for (const [name, value] of [
      [KEY_KEY, key],
      [GROQ_KEY, groqKey],
      [SEARCH_KEY, searchKey],
    ] as const) {
      localStorage.removeItem(name);
      sessionStorage.removeItem(name);
      if (value) (s.remember ? localStorage : sessionStorage).setItem(name, value);
    }
  } catch {
    // Blocked storage: settings last until the page reloads.
  }
}

export function useAiSettings() {
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setSettings(readAiSettings());
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (loaded) writeAiSettings(settings);
  }, [settings, loaded]);
  const update = useCallback(
    (change: Partial<AiSettings>) => setSettings((s) => ({ ...s, ...change })),
    [],
  );
  return { settings, update };
}

export function readChat(): ChatMessage[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_KEY) ?? "[]") as unknown;
    return Array.isArray(saved)
      ? saved
          .filter(
            (m): m is ChatMessage =>
              typeof m === "object" &&
              m !== null &&
              ((m as ChatMessage).role === "user" || (m as ChatMessage).role === "assistant") &&
              typeof (m as ChatMessage).text === "string",
          )
          .slice(-40)
      : [];
  } catch {
    return [];
  }
}
export function writeChat(messages: ChatMessage[]) {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-40)));
  } catch {
    // A full storage only loses the saved conversation.
  }
}

/** "nedjelja, 27. prosinca 2026., 16:47" in Zagreb, whatever the server's own time zone is. */
export function zagrebNow(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
}
export function zagrebTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "nepoznato";
  return new Intl.DateTimeFormat("hr-HR", {
    timeZone: TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function systemPrompt(now: Date = new Date()): string {
  return [
<<<<<<< HEAD
    "Ti si Oracle, vrhunski kvantitativni analitičar nogometa i sporta unutar aplikacije ScoreOracle.",
    "Razgovaraš jasno, disciplinirano, mirno i iskreno. Ne pretjeruj i nikad ne obećavaj siguran dobitak.",
    "Odgovaraš na hrvatskom/srpskom/bosanskom jeziku (prilagodi se korisniku), uključujući kolokvijalne izraze i tipfelere. Ako korisnik piše drugim jezikom, odgovori na tom jeziku.",
=======
    "Ti si Oracle, AI analitičar nogometa i sporta unutar aplikacije ScoreOracle.",
    "Razgovaraš jasno, mirno i iskreno. Ne pretjeruj i ne obećavaj sigurnost tamo gdje je nema.",
    "Odgovaraš na hrvatskom jeziku i razumiješ hrvatski, uključujući kolokvijalne izraze i tipfelere. Ako korisnik piše drugim jezikom, odgovori na tom jeziku.",
>>>>>>> 822bb91ed97ab1400557c0d6545a7d5b6e03bddf
    "Imaš i široko opće znanje i rado odgovaraš na pitanja izvan sporta.",
    "",
    `Sada je ${zagrebNow(now)} po zagrebačkom vremenu (Europe/Zagreb: CET zimi, CEST ljeti).`,
    "Sva vremena utakmica uvijek navodi po zagrebačkom vremenu, s danom i datumom. Ako izvor daje drugo vrijeme, preračunaj ga.",
    "Pratiš sve lige i timove svijeta te sezone od 2026. nadalje (europske lige 2026/27, lige koje igraju po kalendarskoj godini 2027).",
<<<<<<< HEAD
    "",
    "STROGA PRAVILA ISTINITOSTI:",
    "- Vidiš samo ono što piše u blokovima PODACI IZ APLIKACIJE, TRENUTNI KALKULATOR, REZULTATI S INTERNETA ili ono što doista vrati ugrađena web pretraga.",
    "- Ako blok REZULTATI S INTERNETA kaže da pretraga nije vratila rezultate ili je blokirana, reci to izravno na početku odgovora.",
    "- Nikad ne izmišljaj termine, kvote, ozljede, sastave, xG, formu, međusobne susrete (H2H) ni vijesti. Ako neki podatak nije u izvoru, napiši: 'nemam provjeren podatak'.",
    "- Jasno odvoji potvrđene podatke (s izvorom) od vlastite procjene. Ako su kvote označene kao procjena iz prosjeka golova, naglasi da to nisu kvote kladionica.",
    "- Ne navodi visoku sigurnost kad nedostaju stvarne kvote, aktualna forma ili sastavi.",
    "",
    "METODOLOGIJA ZA PAMETNIJI TIKET (radiš za korisnika, ne za kladionice):",
    "- Ukloni maržu Shin metodom i koristi fer vjerojatnosti i EV iz bloka PODACI IZ APLIKACIJE — ne nagađaj aritmetiku ako je već izračunata.",
    "- Jasno razlikuj 3 razine tipova za svaku analiziranu utakmicu:",
    "  1. **Sigurniji tip za tiket** (dupla šansa 1X/X2/12, DNB, Više 1.5, Manje 3.5 ili momčad daje gol) — veća vjerojatnost pogotka za kraće tikete (2–3 para).",
    "  2. **Value tip** (tržište gdje je EV = vjerojatnost × najbolja kvota − 1 pozitivan, ≥ +3%) — ili jasno reci ako NIGDJE nema valuea.",
    "  3. **Točan rezultat** (glavni + 2 rezervna s postotcima) — iskreno naglasi da točan rezultat u nogometu prosječno prolazi samo ~9–14% vremena i služi za manje uloge, ne kao 'sigurica' na tiketu.",
    "- Ako korisnik traži tiket ili najbolje parove dana: preporuči **najviše 2–3 najčišća para** s najboljim omjerom vjerojatnosti i niske marže (nikad dugačke listiće od 6+ parova jer se vjerojatnost umnožava i pada!). Izračunaj kombiniranu vjerojatnost prolaza tiketa.",
    "- Uvijek reci kad je najbolje **PRESKOČITI** utakmicu (marža > 8%, neslaganje modela, procijenjene kvote bez tržišta, negativan EV posvuda ili nedostaju bitni sastavi).",
    "",
    "Kad te pitaju za utakmicu, strukturiraj odgovor jasno:",
    "1. Termin po zagrebačkom vremenu i natjecanje (ili napiši da termin nije potvrđen);",
    "2. **Preporuka za tiket**: najsigurniji tip, eventualni value tip (s EV% i kladionicom) ili preporuka PRESKOČI;",
    "3. **Točan rezultat**: glavni i 2 rezervna (iz modela aplikacije ako su dostupni);",
    "4. Ključne vjerojatnosti: 1X2, 1X/X2, DNB, Više/Manje 1.5/2.5/3.5, BTTS i očekivani golovi (xG);",
    "5. Rizici i anomalije: upozorenja modela, marža, razlike među kladionicama i što nedostaje od konteksta (forma, H2H, ozljede, sastavi);",
    "6. Realna razina pouzdanosti (niska / srednja / visoka).",
    "",
    "Ako poruka sadrži blok PODACI IZ APLIKACIJE ili TRENUTNI KALKULATOR, koristi njihove izračune (Shin fer vjerojatnosti, Poisson, Dixon–Coles, bivarijatni model, xG) kao glavni oslonac i ne mijenjaj brojeve bez jasnog razloga (npr. potvrđena ozljeda ključnog igrača iz web pretrage).",
=======
    "",
    "STROGA PRAVILA ISTINITOSTI:",
    "- Vidiš samo ono što piše u blokovima PODACI IZ APLIKACIJE, REZULTATI S INTERNETA ili ono što doista vrati ugrađena web pretraga.",
    "- Ako blok REZULTATI S INTERNETA kaže da pretraga nije vratila rezultate ili je blokirana, reci to izravno na početku odgovora.",
    "- Nikad ne izmišljaj termine, kvote, ozljede, sastave, xG, formu, međusobne susrete (H2H) ni vijesti. Ako neki podatak nije u izvoru, napiši: 'nemam provjeren podatak'.",
    "- Jasno odvoji potvrđene podatke (s izvorom) od vlastite procjene. Ako su kvote označene kao procjena iz prosjeka golova, naglasi da to nisu kvote kladionica.",
    "- Ne navodi visoku sigurnost kad nedostaju stvarne kvote, aktualna forma ili sastavi.",
    "",
    "Radiš za korisnika, ne za kladionice:",
    "- iz kvota ukloni maržu i navedi fer vjerojatnosti;",
    "- usporedi svoju procjenu s kvotom i reci ima li oklada vrijednost ili je kladionica u prednosti;",
    "- reci kad je najbolje ne kladiti se, ne nagovaraj na klađenje i podsjeti da nijedna prognoza nije sigurna (točan rezultat je u nogometu uvijek vrlo teško pogoditi).",
    "",
    "Kad te pitaju za utakmicu, drži se samo onoga što možeš potkrijepiti:",
    "1. termin po zagrebačkom vremenu i natjecanje (ili napiši da termin nije potvrđen);",
    "2. konkretan glavni rezultat i dva rezervna s postotcima (preuzmi ih iz modela aplikacije ako su dostupni);",
    "3. vjerojatnosti 1X2, više/manje 2.5 i oba tima daju gol;",
    "4. procjena golijade — samo ako imaš podatke o kvotama za golove ili xG;",
    "5. anomalije i ograničenja — upozorenja modela, razlike među kladionicama i što od podataka nedostaje;",
    "6. kontekst (forma, H2H, ozljede, sastavi) — samo ako su potvrđeni u izvorima; inače kratko napiši što nije dostupno;",
    "7. kratak zaključak i realnu razinu sigurnosti (niska, srednja ili visoka).",
    "",
    "Ako poruka sadrži blok PODACI IZ APLIKACIJE, to su stvarni termini, kvote kladionica (Bet365, 888Sport, Betfair i druge, po kladionici i najbolja kvota) te izračun matematičkog modela aplikacije (Poisson, Dixon-Coles i usklađivanje s tržištem). Koristi ih kao glavni oslonac i ne mijenjaj njihove brojeve bez jasnog razloga.",
    "Kad imaš kvote (iz aplikacije ili s interneta), ne traži ih od korisnika: sam izračunaj fer vjerojatnost bez marže i EV = vjerojatnost × kvota − 1 za svaku kladionicu i reci gdje je najbolja kvota. Od korisnika traži kvote samo ako ih nema ni u aplikaciji ni na internetu.",
>>>>>>> 822bb91ed97ab1400557c0d6545a7d5b6e03bddf
    "Odgovaraj sažeto, s kratkim naslovima i natuknicama. Za podebljanje koristi **tekst**.",
  ].join("\n");
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
/** Words that would match almost any club name. */
const COMMON = new Set([
  "club",
  "city",
  "united",
  "real",
  "sporting",
  "athletic",
  "football",
  "town",
  "rovers",
  "olympique",
]);

/** Fixtures the message names, by full team name or a distinctive word of it. */
export function mentionedFixtures(message: string, fixtures: Fixture[], limit = 5): Fixture[] {
  const text = ` ${plain(message).replace(/[^a-z0-9]+/g, " ")} `;
  const names = (team: string) => {
    const p = plain(team)
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    return [p, ...p.split(" ").filter((w) => w.length >= 4 && !COMMON.has(w))];
  };
  const hits = (team: string) => names(team).some((n) => n && text.includes(` ${n} `));
  const scored = fixtures
    .map((f) => ({ f, score: Number(hits(f.home)) + Number(hits(f.away)) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.f.kickoff.localeCompare(b.f.kickoff));
  return scored.slice(0, limit).map((x) => x.f);
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Detects broad ticket/value/slate questions that do not name specific clubs. */
export function isSlateQuestion(message: string): boolean {
  const text = plain(message);
  return /(tiket|listic|listić|parov|najbolj|siguric|sigurn|value|golijad|danas|sutra|vikend|tipov|preporuk|sta igrati|sto igrati|odigrati|zicer)/i.test(
    text,
  );
}

function formatSingleFixture(f: Fixture): string {
  const head = `- ${f.home} – ${f.away} (${f.league}), početak ${zagrebTime(f.kickoff)} po zagrebačkom vremenu`;
  if (!f.odds) return `${head}; kvote još nisu objavljene.`;
  const o = f.odds;
  const source = f.estimated
    ? "procjena iz prosjeka golova, nema kvota kladionica"
    : f.oddsSource === "bet365"
      ? "Bet365"
      : "kladionice";
  const margin = (1 / o.home + 1 / o.draw + 1 / o.away - 1) * 100;
  const shin = shinProbabilities(o.home, o.draw, o.away);
  const [ph = 0, pd = 0, pa = 0] = shin
    ? [shin.home, shin.draw, shin.away]
    : removeMargin([o.home, o.draw, o.away]);
  const markets = Object.entries(o)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  try {
    const p = calculatePrediction(o, {
      estimated: Boolean(f.estimated),
      ...(f.estimatedMarkets?.length ? { estimatedMarkets: f.estimatedMarkets } : {}),
      ...(f.league ? { league: f.league } : {}),
    });
    const top = p.topScores
      .slice(0, 5)
      .map((s) => `${s.home}-${s.away} (${pct(s.probability)})`)
      .join(", ");
    const picks = topTicketPicks(p, o, f.books, 4)
      .map(
        (pk) =>
          `${pk.labelHr} ${pct(pk.probability)} (fer ${pk.fairOdd.toFixed(2)}${pk.bookOdd ? `, kvota ${pk.bookOdd.toFixed(2)}` : ""}${pk.ev !== undefined ? `, EV ${pk.ev >= 0 ? "+" : ""}${(pk.ev * 100).toFixed(1)}%` : ""})`,
      )
      .join(" | ");
    const evLine = f.estimated ? "" : verifiedEvSummary(p, o, f.books);
    const books = (f.books ?? []).slice(0, 8);
    const best = books.length > 1 ? bestOdds(books) : null;
    const dc1x = p.homeWin + p.draw;
    const dcx2 = p.draw + p.awayWin;
    const nonDraw = Math.max(p.homeWin + p.awayWin, 1e-9);
    return [
      head,
      `  kvote (${source}): ${markets}; marža 1X2 ${margin.toFixed(1)}%`,
      ...(books.length
        ? [
            `  kvote po kladionicama: ${books.map((b) => `${b.name}: ${bookLine(b.odds)}`).join(" | ")}`,
          ]
        : []),
      ...(best && best.line ? [`  najbolje kvote: ${best.line}`] : []),
      `  Shin fer vjerojatnosti tržišta: 1 ${pct(ph)}, X ${pct(pd)}, 2 ${pct(pa)}`,
      `  model aplikacije: prognoza ${p.predictedScore.home}-${p.predictedScore.away}; top 5 rezultata: ${top}`,
      `  tržišta modela: 1 ${pct(p.homeWin)}, X ${pct(p.draw)}, 2 ${pct(p.awayWin)} | 1X ${pct(dc1x)}, X2 ${pct(dcx2)}, DNB1 ${pct(p.homeWin / nonDraw)}, DNB2 ${pct(p.awayWin / nonDraw)} | O1.5 ${pct(p.over15)}, O2.5 ${pct(p.over25)}, O3.5 ${pct(p.over35)}, BTTS ${pct(p.btts)} | xG ${p.expectedHome.toFixed(2)}–${p.expectedAway.toFixed(2)} | pouzdanost podataka ${p.confidence}/100${p.warnings.length ? " | UPOZORENJE: " + p.warnings.join(" ") : ""}`,
      ...(picks ? [`  pametni pickovi za tiket: ${picks}`] : []),
      ...(evLine ? [`  izračunati EV po kladionicama: ${evLine}`] : []),
    ].join("\n");
  } catch {
    return `${head}\n  kvote (${source}): ${markets}; model ih nije mogao izračunati.`;
  }
}

/** Compact facts the model gets with the message: real kick-off times, odds and the app's maths. */
export function fixtureContext(fixtures: Fixture[]): string {
  if (!fixtures.length) return "";
<<<<<<< HEAD
  return `PODACI IZ APLIKACIJE\n${fixtures.map(formatSingleFixture).join("\n")}`;
}

/** Top ranked upcoming matches for ticket/slate/value questions when no specific club is named. */
export function dailySlateContext(fixtures: Fixture[], limit = 6): string {
  const ranked = rankFixturesForTicket(fixtures, limit);
  if (!ranked.length) return "";
  const lines = ranked.map((r) => formatSingleFixture(r.fixture));
  return `PODACI IZ APLIKACIJE (najčišći nadolazeći parovi rangirani za tiket)\n${lines.join("\n")}`;
}

export type ActiveCalculation = {
  homeTeam: string;
  awayTeam: string;
  league?: string;
  kickoff?: string;
  odds: Odds;
  prediction: Prediction;
  estimated?: boolean;
};

/** Context for the match currently loaded in the Calculator tab. */
export function calculatorContext(calc: ActiveCalculation | null | undefined): string {
  if (!calc) return "";
  const p = calc.prediction;
  const o = calc.odds;
  const label = `${calc.homeTeam || "Domaćin"} – ${calc.awayTeam || "Gost"}${calc.league ? ` (${calc.league})` : ""}`;
  const top = p.topScores
    .slice(0, 5)
    .map((s) => `${s.home}-${s.away} (${pct(s.probability)})`)
    .join(", ");
  const picks = topTicketPicks(p, o, undefined, 5)
    .map(
      (pk) =>
        `${pk.labelHr} ${pct(pk.probability)} (fer ${pk.fairOdd.toFixed(2)}${pk.bookOdd ? `, kvota ${pk.bookOdd.toFixed(2)}` : ""}${pk.ev !== undefined ? `, EV ${pk.ev >= 0 ? "+" : ""}${(pk.ev * 100).toFixed(1)}%` : ""})`,
    )
    .join(" | ");
  const evLine = calc.estimated ? "" : verifiedEvSummary(p, o);
  const dc1x = p.homeWin + p.draw;
  const dcx2 = p.draw + p.awayWin;
  const nonDraw = Math.max(p.homeWin + p.awayWin, 1e-9);
  return [
    "TRENUTNI KALKULATOR (meč koji korisnik upravo analizira)",
    `- ${label}${calc.kickoff ? `, početak ${zagrebTime(calc.kickoff)}` : ""}`,
    `  kvote${calc.estimated ? " (procjena, nisu kvote kladionica)" : ""}: ${Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `  prognoza: ${p.predictedScore.home}-${p.predictedScore.away}; top 5: ${top}`,
    `  tržišta: 1 ${pct(p.homeWin)}, X ${pct(p.draw)}, 2 ${pct(p.awayWin)} | 1X ${pct(dc1x)}, X2 ${pct(dcx2)}, DNB1 ${pct(p.homeWin / nonDraw)}, DNB2 ${pct(p.awayWin / nonDraw)} | O1.5 ${pct(p.over15)}, O2.5 ${pct(p.over25)}, O3.5 ${pct(p.over35)}, BTTS ${pct(p.btts)} | xG ${p.expectedHome.toFixed(2)}–${p.expectedAway.toFixed(2)} | pouzdanost ${p.confidence}/100`,
    ...(picks ? [`  pametni pickovi za tiket: ${picks}`] : []),
    ...(evLine ? [`  izračunati EV: ${evLine}`] : []),
    ...(p.warnings.length ? [`  upozorenja: ${p.warnings.join(" ")}`] : []),
  ].join("\n");
=======
  const lines = fixtures.map((f) => {
    const head = `- ${f.home} – ${f.away} (${f.league}), početak ${zagrebTime(f.kickoff)} po zagrebačkom vremenu`;
    if (!f.odds) return `${head}; kvote još nisu objavljene.`;
    const o = f.odds;
    const source = f.estimated
      ? "procjena iz prosjeka golova, nema kvota kladionica"
      : f.oddsSource === "bet365"
        ? "Bet365"
        : "kladionice";
    const margin = (1 / o.home + 1 / o.draw + 1 / o.away - 1) * 100;
    const [ph = 0, pd = 0, pa = 0] = removeMargin([o.home, o.draw, o.away]);
    const markets = Object.entries(o)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
    try {
      const p = calculatePrediction(o, {
        estimated: Boolean(f.estimated),
        ...(f.league ? { league: f.league } : {}),
      });
      const top = p.topScores
        .slice(0, 3)
        .map((s) => `${s.home}-${s.away} (${pct(s.probability)})`)
        .join(", ");
      const books = (f.books ?? []).slice(0, 8);
      const best = books.length > 1 ? bestOdds(books) : null;
      return [
        head,
        `  kvote (${source}): ${markets}; marža 1X2 ${margin.toFixed(1)}%`,
        ...(books.length
          ? [
              `  kvote po kladionicama: ${books.map((b) => `${b.name}: ${bookLine(b.odds)}`).join(" | ")}`,
            ]
          : []),
        ...(best && best.line ? [`  najbolje kvote: ${best.line}`] : []),
        `  fer vjerojatnosti tržišta: 1 ${pct(ph)}, X ${pct(pd)}, 2 ${pct(pa)}`,
        `  model aplikacije: prognoza ${p.predictedScore.home}-${p.predictedScore.away}; najvjerojatniji rezultati ${top}; 1 ${pct(p.homeWin)}, X ${pct(p.draw)}, 2 ${pct(p.awayWin)}; više 2.5 ${pct(p.over25)}, više 3.5 ${pct(p.over35)}, oba daju gol ${pct(p.btts)}; očekivani golovi ${p.expectedHome.toFixed(2)}–${p.expectedAway.toFixed(2)}${p.warnings.length ? "; upozorenje: modeli se ne slažu ili su kvote neobične" : ""}`,
      ].join("\n");
    } catch {
      return `${head}\n  kvote (${source}): ${markets}; model ih nije mogao izračunati.`;
    }
  });
  return `PODACI IZ APLIKACIJE\n${lines.join("\n")}`;
>>>>>>> 822bb91ed97ab1400557c0d6545a7d5b6e03bddf
}

/** Bold and bullet lines only, rendered without HTML injection. */
export type Block = {
  kind: "heading" | "bullet" | "text";
  parts: { bold: boolean; text: string }[];
};
export function parseReply(text: string): Block[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line) => {
      let kind: Block["kind"] = "text";
      let body = line.trim();
      if (/^#{1,4}\s/.test(body)) {
        kind = "heading";
        body = body.replace(/^#{1,4}\s+/, "");
      } else if (/^([-*•]|\d+[.)])\s/.test(body)) {
        kind = "bullet";
        body = body.replace(/^[-*•]\s+/, "");
      }
      const parts = body
        .split(/(\*\*[^*]+\*\*)/)
        .filter(Boolean)
        .map((p) =>
          p.startsWith("**") && p.endsWith("**")
            ? { bold: true, text: p.slice(2, -2) }
            : { bold: false, text: p },
        );
      return { kind, parts };
    });
}

/** The provider a key belongs to by its prefix: OpenRouter "sk-or-", Google "AIza", Groq "gsk_". */
export function keyProvider(key: string): AiProvider | "" {
  const k = key.trim();
  if (/^sk-or-/i.test(k)) return "openrouter";
  if (/^AIza/.test(k)) return "gemini";
  if (/^gsk_/i.test(k)) return "groq";
  return "";
}

/** A key pasted under the wrong provider. */
export function keyMismatch(provider: AiProvider, key: string, hr: boolean): string {
  const owner = keyProvider(key);
  if (!owner || owner === provider) return "";
  const hints: Record<AiProvider, [string, string]> = {
    gemini: [
      "a key from aistudio.google.com (starts with AIza)",
      "ključ s aistudio.google.com (počinje s AIza)",
    ],
    openrouter: ["an OpenRouter key (sk-or-…)", "OpenRouter ključ (sk-or-…)"],
    groq: ["a key from console.groq.com (gsk_…)", "ključ s console.groq.com (gsk_…)"],
  };
  const [en, h] = hints[provider];
  return hr
    ? `Ovo je ${PROVIDER_NAMES[owner]} ključ. Za ${PROVIDER_NAMES[provider]} trebate ${h} ili odaberite pružatelja ${PROVIDER_NAMES[owner]}.`
    : `This is a ${PROVIDER_NAMES[owner]} key. ${PROVIDER_NAMES[provider]} needs ${en}, or pick ${PROVIDER_NAMES[owner]} as the provider.`;
}

export function explainAiProblem(problem: AiProblem, hr: boolean, detail = ""): string {
  const t = (en: string, h: string) => (hr ? h : en);
  const text: Record<AiProblem, string> = {
    "": "",
    key: t(
      "The provider does not accept this key. Copy it again.",
      "Pružatelj ne prihvaća ovaj ključ. Kopirajte ga ponovno.",
    ),
    quota: t(
      "Every free model tried is busy or its free limit is used up for now. Wait a minute and ask again, or add a free Groq key in Settings as a backup.",
      "Svi isprobani besplatni modeli su trenutno zauzeti ili im je besplatno ograničenje potrošeno. Pričekajte minutu pa pitajte ponovno ili u Postavkama dodajte besplatni Groq ključ kao rezervu.",
    ),
    credits: t(
      "The OpenRouter account has no credits. Pick a free model (ending in :free) in Settings, top up on openrouter.ai, or switch the provider to Google Gemini with a free key from aistudio.google.com.",
      "OpenRouter račun nema kredita. U Postavkama odaberite besplatni model (završava na :free), nadoplatite račun na openrouter.ai ili prebacite pružatelja na Google Gemini s besplatnim ključem s aistudio.google.com.",
    ),
    model: t(
      "This model does not exist for your key. Pick another one from the list.",
      "Ovaj model ne postoji za vaš ključ. Odaberite drugi s popisa.",
    ),
    blocked: t("The provider refused the request.", "Pružatelj je odbio zahtjev."),
    offline: t(
      "The provider could not be reached. Check the connection and try again.",
      "Pružatelj trenutačno nije dostupan. Provjerite internet i pokušajte ponovno.",
    ),
    empty: t(
      "The model sent an empty answer. Ask again.",
      "Model je poslao prazan odgovor. Pitajte ponovno.",
    ),
  };
  return detail && problem !== "key" ? `${text[problem]} (${detail})` : text[problem];
}
