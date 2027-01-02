import { useCallback, useEffect, useState } from "react";
import {
  calculatePrediction,
  fixtureModelOptions,
  removeMargin,
  type Odds,
  type Prediction,
} from "./calculationEngine";
import { shinProbabilities } from "./marketSharpness";
import { rankFixturesForTicket, topTicketPicks, verifiedEvSummary } from "./ticketPicks";
import { buildUnifiedScoreMatrix, formatUnifiedToolOutput } from "./unifiedEngine";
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
  /** Trace of the 5-layer quant + news guardrail pipeline executed for this answer. */
  toolSteps?: string[] | undefined;
  noArbitrageOk?: boolean | undefined;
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
  remember: true,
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
    const remember = saved.remember !== false;
    const store = remember ? localStorage : sessionStorage;
    const otherStore = remember ? sessionStorage : localStorage;
    const key = store.getItem(KEY_KEY) ?? otherStore.getItem(KEY_KEY) ?? "";
    const groqKey = store.getItem(GROQ_KEY) ?? otherStore.getItem(GROQ_KEY) ?? "";
    const searchKey = store.getItem(SEARCH_KEY) ?? otherStore.getItem(SEARCH_KEY) ?? "";
    return {
      provider,
      key,
      model:
        typeof saved.model === "string" && saved.model ? saved.model : DEFAULT_MODELS[provider],
      web: saved.web !== false,
      remember,
      active: (saved.active === true || Boolean(key)) && Boolean(key),
      groqKey,
      searchKey,
    };
  } catch {
    return DEFAULT_AI;
  }
}

export function writeAiSettings(s: AiSettings) {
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

export function clearStoredAiKeys() {
  try {
    for (const name of [KEY_KEY, GROQ_KEY, SEARCH_KEY]) {
      localStorage.removeItem(name);
      sessionStorage.removeItem(name);
    }
  } catch {
    // Ignore blocked storage.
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
    (change: Partial<AiSettings>) =>
      setSettings((s) => {
        const next = { ...s, ...change };
        if (loaded) writeAiSettings(next);
        return next;
      }),
    [loaded],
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
    "Ti si Oracle, vrhunski kvantitativni analitičar nogometa i sporta unutar aplikacije ScoreOracle.",
    "Razgovaraš jasno, disciplinirano, mirno i iskreno. Ne pretjeruj i nikad ne obećavaj siguran dobitak.",
    "Odgovaraš na hrvatskom/srpskom/bosanskom jeziku (prilagodi se korisniku), uključujući kolokvijalne izraze i tipfelere. Ako korisnik piše drugim jezikom, odgovori na tom jeziku.",
    "Imaš i široko opće znanje i rado odgovaraš na pitanja izvan sporta.",
    "",
    `Sada je ${zagrebNow(now)} po zagrebačkom vremenu (Europe/Zagreb: CET zimi, CEST ljeti).`,
    "Sva vremena utakmica uvijek navodi po zagrebačkom vremenu, s danom i datumom. Ako izvor daje drugo vrijeme, preračunaj ga.",
    "Pratiš sve lige i timove svijeta te sezone od 2026. nadalje (europske lige 2026/27, lige koje igraju po kalendarskoj godini 2027).",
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
    "5-SLOJNA ARHITEKTURA ALATA (nikad ne pogađaš napamet):",
    "- Sloj 1 (Quant Engine): Sva tržišta (1X2, 1X/X2, BTTS, O1.5/2.5/3.5, Točan rezultat Top-4 klaster, HT/FT) izlaze iz JEDINSTVENE 11×11 matrice u bloku [UNIFIED QUANT ENGINE]. Nikad ne izmišljaj vlastite vjerojatnosti.",
    "- Sloj 2 & 3 (News Scout & Ograničena korekcija): Nestrukturirane vijesti (ozljede, kiša/vjetar, rotacija, derbi tenzije) smiju pomaknuti parametre motora samo strogo ograničeno (±8% / raspon [0.88, 1.08] xG, [0.90, 1.12] tempo), nakon čega koristiš preračunati izlaz motora.",
    "- Sloj 4 (Guardrail bez arbitraže): Uvijek poštuj konzistentnost matrice (Σ 1X2 = 100%, O1.5 ≥ O2.5 ≥ O3.5, BTTS ≤ O1.5) i navedi raspon pouzdanosti (CI ±%). Nikad ne preporučuj npr. 0:0 kao najvjerojatniji uz Over 2.5!",
    "- Sloj 5 (Čovjeku razumljiv izlaz): Za +EV prilike spomeni disciplinirani 0,25× Kelly ulog umjesto rizičnog agresivnog ulaganja.",
    "",
    "Ako poruka sadrži blok PODACI IZ APLIKACIJE, [UNIFIED QUANT ENGINE] ili TRENUTNI KALKULATOR, koristi njihove izračune (Shin fer vjerojatnosti, Poisson, Dixon–Coles, bivarijatni model, negativna binomna O3.5 repna distribucija, 6-segmentni HT/FT Markov, xG) kao glavni oslonac.",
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
      ...fixtureModelOptions(f),
      estimated: Boolean(f.estimated),
      ...(f.estimatedMarkets?.length ? { estimatedMarkets: f.estimatedMarkets } : {}),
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
    const formBits = [
      f.homeForm ? `${f.home} forma ${f.homeForm}${f.homeRecord ? ` (${f.homeRecord})` : ""}` : "",
      f.awayForm ? `${f.away} forma ${f.awayForm}${f.awayRecord ? ` (${f.awayRecord})` : ""}` : "",
      f.h2h ? `H2H (domaćin prvi): ${f.h2h}` : "",
    ].filter(Boolean);
    const unifiedBlock = formatUnifiedToolOutput(f);
    return [
      head,
      `  kvote (${source}): ${markets}; marža 1X2 ${margin.toFixed(1)}%`,
      ...(formBits.length ? [`  forma i H2H (iz ESPN): ${formBits.join(" | ")}`] : []),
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
      unifiedBlock,
    ].join("\n");
  } catch {
    return `${head}\n  kvote (${source}): ${markets}; model ih nije mogao izračunati.`;
  }
}

/** Compact facts the model gets with the message: real kick-off times, odds and the app's maths. */
export function fixtureContext(fixtures: Fixture[]): string {
  if (!fixtures.length) return "";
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
  homeForm?: string;
  awayForm?: string;
  h2h?: string;
  books?: Fixture["books"];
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
  const picks = topTicketPicks(p, o, calc.books, 5)
    .map(
      (pk) =>
        `${pk.labelHr} ${pct(pk.probability)} (fer ${pk.fairOdd.toFixed(2)}${pk.bookOdd ? `, kvota ${pk.bookOdd.toFixed(2)}` : ""}${pk.ev !== undefined ? `, EV ${pk.ev >= 0 ? "+" : ""}${(pk.ev * 100).toFixed(1)}%` : ""})`,
    )
    .join(" | ");
  const evLine = calc.estimated ? "" : verifiedEvSummary(p, o, calc.books);
  const dc1x = p.homeWin + p.draw;
  const dcx2 = p.draw + p.awayWin;
  const nonDraw = Math.max(p.homeWin + p.awayWin, 1e-9);
  const formBits = [
    calc.homeForm ? `${calc.homeTeam || "Domaćin"} forma ${calc.homeForm}` : "",
    calc.awayForm ? `${calc.awayTeam || "Gost"} forma ${calc.awayForm}` : "",
    calc.h2h ? `H2H: ${calc.h2h}` : "",
  ].filter(Boolean);
  const unified = buildUnifiedScoreMatrix({
    lambdaHome: p.expectedHome,
    lambdaAway: p.expectedAway,
  });
  const htTop3 = [...unified.htftMatrix]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 3)
    .map((c) => `${c.code} ${pct(c.probability)}`)
    .join(", ");
  return [
    "TRENUTNI KALKULATOR (meč koji korisnik upravo analizira)",
    `- ${label}${calc.kickoff ? `, početak ${zagrebTime(calc.kickoff)}` : ""}`,
    `  kvote${calc.estimated ? " (procjena, nisu kvote kladionica)" : ""}: ${Object.entries(o)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
    ...(formBits.length ? [`  forma i H2H: ${formBits.join(" | ")}`] : []),
    `  prognoza: ${p.predictedScore.home}-${p.predictedScore.away}; top 5: ${top} (Top-4 klaster ${pct(unified.top4ClusterProb)})`,
    `  tržišta: 1 ${pct(p.homeWin)}, X ${pct(p.draw)}, 2 ${pct(p.awayWin)} | 1X ${pct(dc1x)}, X2 ${pct(dcx2)}, DNB1 ${pct(p.homeWin / nonDraw)}, DNB2 ${pct(p.awayWin / nonDraw)} | O1.5 ${pct(p.over15)}, O2.5 ${pct(p.over25)}, O3.5 (heavy-tail) ${pct(unified.over35)}, BTTS ${pct(p.btts)} | xG ${p.expectedHome.toFixed(2)}–${p.expectedAway.toFixed(2)} | pouzdanost ${p.confidence}/100`,
    `  HT/FT (6-seg. Markov, 2H ~${unified.stoppageMinutes2H}' nadoknade): Top-3 [${htTop3}] (pokrivenost ${pct(unified.htftTop3Coverage)})`,
    `  [UNIFIED QUANT ENGINE · NO-ARBITRAGE ${unified.noArbitrageOk ? "OK" : "CHECK"}]: ${unified.coherenceChecks.join(" · ")}`,
    ...(picks ? [`  pametni pickovi za tiket: ${picks}`] : []),
    ...(evLine ? [`  izračunati EV: ${evLine}`] : []),
    ...(p.warnings.length ? [`  upozorenja: ${p.warnings.join(" ")}`] : []),
  ].join("\n");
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
