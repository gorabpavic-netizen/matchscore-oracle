import type { Source } from "./aiAssistant";

export type WebResult = Source & { snippet: string };
export type WebFound = {
  results: WebResult[];
  engine: "tavily" | "duckduckgo" | "";
  problem: string;
};

const TAVILY = "https://api.tavily.com/search";
const DDG = "https://html.duckduckgo.com/html/";
const MAX_RESULTS = 6;
const NOTHING: WebFound = { results: [], engine: "", problem: "" };

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
  "#x27": "'",
};
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(
      /&(#?\w+);/g,
      (m, e: string) =>
        ENTITIES[e] ?? (/^#\d+$/.test(e) ? String.fromCharCode(Number(e.slice(1))) : m),
    )
    .replace(/\s+/g, " ")
    .trim();
}
/** DuckDuckGo wraps result links in its own redirect; this returns the page itself. */
function target(href: string): string {
  const raw = href.replace(/&amp;/g, "&");
  const m = /[?&]uddg=([^&]+)/.exec(raw);
  const url = m?.[1] ? decodeURIComponent(m[1]) : raw.startsWith("//") ? `https:${raw}` : raw;
  return /^https?:\/\//.test(url) ? url : "";
}

/** Reads DuckDuckGo's plain HTML results page, ads left out. */
export function readDuckDuckGo(html: string): WebResult[] {
  const out: WebResult[] = [];
  for (const block of html.split(/<div[^>]+class="[^"]*\bresult\b/).slice(1)) {
    if (/result--ad|badge--ad/.test(block.slice(0, 400))) continue;
    const link = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!link?.[1]) continue;
    const url = target(link[1]);
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/(a|div|td)>/.exec(block)?.[1] ?? "";
    out.push({ title: text(link[2] ?? "") || url, url, snippet: text(snippet).slice(0, 400) });
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

async function tavily(query: string, key: string): Promise<WebFound> {
  try {
    const response = await fetch(TAVILY, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, search_depth: "basic", max_results: MAX_RESULTS }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok)
      return {
        ...NOTHING,
        problem: response.status === 401 || response.status === 403 ? "key" : "quota",
      };
    const body = (await response.json().catch(() => null)) as {
      results?: { title?: string; url?: string; content?: string }[];
    } | null;
    const results = (body?.results ?? []).flatMap((r) =>
      r.url
        ? [{ title: r.title ?? r.url, url: r.url, snippet: (r.content ?? "").slice(0, 400) }]
        : [],
    );
    return { results, engine: "tavily", problem: "" };
  } catch {
    return { ...NOTHING, problem: "offline" };
  }
}

async function duckDuckGo(query: string): Promise<WebFound> {
  try {
    const response = await fetch(DDG, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        "Accept-Language": "hr,en;q=0.8",
      },
      body: new URLSearchParams({ q: query, kl: "wt-wt" }).toString(),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return { ...NOTHING, problem: "blocked" };
    const results = readDuckDuckGo(await response.text());
    return { results, engine: "duckduckgo", problem: results.length ? "" : "blocked" };
  } catch {
    return { ...NOTHING, problem: "offline" };
  }
}

/** Searches the internet with the visitor's free Tavily key, else with DuckDuckGo (no key). */
export async function webSearch(query: string, searchKey?: string): Promise<WebFound> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!q) return NOTHING;
  if (searchKey) {
    const found = await tavily(q, searchKey);
    if (found.results.length) return found;
  }
  return duckDuckGo(q);
}

/** Checks a Tavily key with one search. */
export async function testSearchKey(key: string) {
  const found = await tavily("football", key);
  return { ok: found.engine === "tavily", problem: found.problem };
}

/** The visitor's question without the app's data block, as a search query. */
export function searchQuery(message: string): string {
  return (message.split("\n\nPODACI IZ APLIKACIJE")[0] ?? "").trim();
}

const PROBLEM_NOTE: Record<string, string> = {
  blocked: "Izvor pretrage je blokirao zahtjev.",
  offline: "Web pretraga trenutačno nije dostupna.",
  key: "Tavily ključ za pretragu nije prihvaćen.",
  quota: "Ograničenje web pretrage je trenutačno potrošeno.",
};

/** Results as a block the model reads with the question. */
export function resultsBlock(found: WebFound, query: string): string {
  if (!found.results.length) {
    const reason = PROBLEM_NOTE[found.problem] ?? "Nema pronađenih stranica.";
    return [
      "REZULTATI S INTERNETA",
      `Pretraga za "${query.slice(0, 120)}" nije vratila provjerene rezultate. (${reason})`,
      "Reci korisniku izravno da web pretraga nije dala podatke i NE izmišljaj ozljede, sastave, formu, H2H, termine ni kvote.",
    ].join("\n");
  }
  const via = found.engine === "tavily" ? "Tavily" : "DuckDuckGo";
  return [
    `REZULTATI S INTERNETA (${via}, pretraga: "${query.slice(0, 120)}")`,
    ...found.results.map((r, i) => `${i + 1}. ${r.title} — ${r.url}\n   ${r.snippet}`),
  ].join("\n");
}
