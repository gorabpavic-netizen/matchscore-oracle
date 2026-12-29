import {
  COUNCIL_AGENTS,
  buildStatisticalCouncil,
  computeCouncilConsensus,
  parseAgentJson,
  type AgentVerdict,
  type CouncilAgentId,
  type CouncilConsensus,
} from "./council";
import { freeModels, FREE_ROUTER } from "./aiAssistant.server";
import type { AiProvider, Source } from "./aiAssistant";
import type { Fixture } from "./appData";
import { resultsBlock, webSearch } from "./webSearch.server";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const OPENROUTER = "https://openrouter.ai/api/v1";
const GROQ = "https://api.groq.com/openai/v1";

type SlotPlan = {
  agentId: CouncilAgentId;
  provider: AiProvider;
  key: string;
  model: string;
  label: string;
};

type KeyInput = {
  provider: AiProvider;
  key: string;
  model?: string | undefined;
  groqKey?: string | undefined;
  searchKey?: string | undefined;
};

function buildDossier(
  fixture: Fixture,
  searchSnippet: string,
  agentFocus: string,
  lang: "en" | "hr",
): string {
  const lines = [
    `MATCH: ${fixture.home} vs ${fixture.away}`,
    `LEAGUE: ${fixture.league || "Football"}`,
    `KICKOFF: ${fixture.kickoff}`,
    `AGENT FOCUS: ${agentFocus}`,
  ];
  if (fixture.odds) {
    const o = fixture.odds;
    lines.push(
      `ODDS (${fixture.oddsSource ?? (fixture.estimated ? "estimated" : "bookmaker")}): 1=${o.home} X=${o.draw} 2=${o.away}` +
        (o.over25 && o.under25 ? ` | O/U 2.5: ${o.over25}/${o.under25}` : "") +
        (o.bttsYes && o.bttsNo ? ` | BTTS: ${o.bttsYes}/${o.bttsNo}` : ""),
    );
  } else {
    lines.push("ODDS: unavailable");
  }
  if (fixture.homeForm || fixture.awayForm) {
    lines.push(
      `RECENT FORM (last 5): ${fixture.home} ${fixture.homeForm ?? "?"} | ${fixture.away} ${fixture.awayForm ?? "?"}`,
    );
  }
  if (fixture.homeRecord || fixture.awayRecord) {
    lines.push(
      `SEASON RECORD: ${fixture.home} ${fixture.homeRecord ?? "?"} | ${fixture.away} ${fixture.awayRecord ?? "?"}`,
    );
  }
  if (fixture.h2h) {
    lines.push(`RECENT H2H (current home first): ${fixture.h2h}`);
  }
  if (fixture.homeAvgFor !== undefined && fixture.awayAvgFor !== undefined) {
    lines.push(
      `RECENT GOALS/GAME: ${fixture.home} scored ${fixture.homeAvgFor.toFixed(2)} conceded ${(fixture.homeAvgAgainst ?? 0).toFixed(2)} | ${fixture.away} scored ${fixture.awayAvgFor.toFixed(2)} conceded ${(fixture.awayAvgAgainst ?? 0).toFixed(2)}`,
    );
  }
  lines.push(
    "",
    "PRE-MATCH CHECKLIST (evaluate strictly from verified dossier + your own web results; flag unknown items honestly):",
    "- Injuries & suspensions",
    "- Recent form & underlying tempo",
    "- Tactics, formations & predicted lineups",
    "- Team morale & manager pressure",
    "- Schedule fatigue / fixture congestion",
    "- Weather & pitch conditions",
    "- Match stakes (title, Europe, relegation, cup tie)",
  );
  if (searchSnippet) lines.push("", searchSnippet);
  lines.push(
    "",
    `LANGUAGE FOR "reasoning" AND "keyFactors": ${lang === "hr" ? "Croatian/Serbian/Bosnian (latinica)" : "English"}.`,
    "PRODUCE EXACTLY ONE CORE 4-PART MATCH PACKAGE (1X2 probabilities, single primary call, single concrete exact score, own confidence 0–100 + reasoning). Do NOT compute separate BTTS or O/U models — downstream math derives them directly from the consensus exact score.",
    'RETURN ONLY VALID JSON (no markdown): {"outcome":"1"|"X"|"2","homeProb":0.45,"drawProb":0.28,"awayProb":0.27,"score":"2-1","confidence":45,"reasoning":"2 concise honest sentences covering key signals","keyFactors":["factor 1","factor 2","factor 3"]}',
  );
  return lines.join("\n");
}

function roleSystemPrompt(agentId: CouncilAgentId): string {
  const meta = COUNCIL_AGENTS.find((a) => a.id === agentId);
  const focus = meta?.defaultFocusEn ?? "Independent football probability assessment.";
  return [
    `You are "${meta?.nameEn ?? agentId}", an independent football analyst in a blind 5-agent panel.`,
    `Your strict specialization: ${focus}`,
    "You work in complete isolation — you NEVER see, guess, or reference any other agent's prediction.",
    "Return ONE calibrated core package per match: 1X2 probabilities summing to 1.0, primary call ('1'|'X'|'2'), one concrete exact score ('H-A'), confidence (0-100), and concise rationale.",
    "Be calibrated and realistic (verifiable 1X2 systems hit ~45–55%; raw exact score hit rate is naturally ~7–10%).",
    "Never guarantee wins. Never invent missing injuries, weather, lineups, or morale facts. Output ONLY valid JSON.",
  ].join(" ");
}

async function callSlot(slot: SlotPlan, dossier: string): Promise<string | null> {
  const system = roleSystemPrompt(slot.agentId);
  try {
    if (slot.provider === "gemini") {
      const r = await fetch(
        `${GEMINI}/models/${encodeURIComponent(slot.model)}:generateContent`,
        {
          method: "POST",
          headers: { "x-goog-api-key": slot.key, "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: dossier }] }],
            generationConfig: { temperature: 0.35, responseMimeType: "application/json" },
          }),
          signal: AbortSignal.timeout(40000),
        },
      );
      if (!r.ok) return null;
      const body = (await r.json().catch(() => null)) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      } | null;
      const text = (body?.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text)
        .join("")
        .trim();
      return text || null;
    }

    const endpoint =
      slot.provider === "groq" ? `${GROQ}/chat/completions` : `${OPENROUTER}/chat/completions`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${slot.key}`,
      "Content-Type": "application/json",
      ...(slot.provider === "openrouter" ? { "X-Title": "ScoreOracle Council" } : {}),
    };
    const r = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: slot.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: dossier },
        ],
        temperature: 0.35,
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!r.ok) return null;
    const body = (await r.json().catch(() => null)) as {
      choices?: { message?: { content?: string | null } }[];
    } | null;
    return body?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

async function buildSlotPlans(keys: KeyInput): Promise<SlotPlan[]> {
  const pool: Array<{ provider: AiProvider; key: string; model: string; label: string }> = [];

  if (keys.provider === "openrouter" && keys.key) {
    const liveFree = await freeModels().catch(() => [] as string[]);
    // Prefer newest distinct model families across the 5 blind seats.
    const chosen: string[] = [];
    const seenFamily = new Set<string>();
    for (const id of liveFree) {
      const fam = id.split("/")[0] ?? id;
      if (!seenFamily.has(fam)) {
        seenFamily.add(fam);
        chosen.push(id);
      }
      if (chosen.length >= 5) break;
    }
    for (const id of liveFree) {
      if (chosen.length >= 5) break;
      if (!chosen.includes(id)) chosen.push(id);
    }
    if (!chosen.length) chosen.push(FREE_ROUTER);
    for (const id of chosen) {
      const short = id.replace(/:free$/, "").split("/").pop() ?? id;
      pool.push({
        provider: "openrouter",
        key: keys.key,
        model: id,
        label: `OR Free · ${short}`,
      });
    }
  }

  if (keys.provider === "gemini" && keys.key) {
    const primary = keys.model || "gemini-2.5-flash";
    pool.push({
      provider: "gemini",
      key: keys.key,
      model: primary,
      label: `Gemini · ${primary.replace(/^gemini-/, "")}`,
    });
    if (primary !== "gemini-2.5-flash-lite") {
      pool.push({
        provider: "gemini",
        key: keys.key,
        model: "gemini-2.5-flash-lite",
        label: "Gemini · 2.5-flash-lite",
      });
    }
  }

  const groqKey = keys.provider === "groq" ? keys.key : keys.groqKey;
  if (groqKey) {
    const groqCandidates = ["openai/gpt-oss-120b", "qwen/qwen3-32b", "llama-3.3-70b-versatile"];
    for (const m of groqCandidates) {
      const short = m.split("/").pop() ?? m;
      pool.push({ provider: "groq", key: groqKey, model: m, label: `Groq Free · ${short}` });
    }
  }

  if (!pool.length) return [];

  // Map 5 seats round-robin across distinct live free models so every seat evaluates independently.
  return COUNCIL_AGENTS.map((agent, i) => {
    const pick = pool[i % pool.length]!;
    return { agentId: agent.id, ...pick };
  });
}

async function runPerAgentWebScouting(
  fixture: Fixture,
  searchKey?: string,
): Promise<{
  snippets: Partial<Record<CouncilAgentId, string>>;
  sources: Source[];
}> {
  const snippets: Partial<Record<CouncilAgentId, string>> = {};
  const seenUrls = new Set<string>();
  const sources: Source[] = [];

  const settled = await Promise.allSettled(
    COUNCIL_AGENTS.map(async (agent) => {
      const query = `${fixture.home} vs ${fixture.away} ${agent.searchAngle}`.trim();
      const found = await webSearch(query, searchKey).catch(() => null);
      return { agentId: agent.id, query, found };
    }),
  );

  for (const res of settled) {
    if (res.status !== "fulfilled" || !res.value.found) continue;
    const { agentId, query, found } = res.value;
    if (found.results.length > 0) {
      const capped = {
        ...found,
        results: found.results.slice(0, 4),
      };
      snippets[agentId] = resultsBlock(capped, query);
      for (const r of found.results) {
        if (!seenUrls.has(r.url) && sources.length < 10) {
          seenUrls.add(r.url);
          sources.push({ title: r.title, url: r.url });
        }
      }
    }
  }

  return { snippets, sources };
}

export async function runCouncilAnalysis(input: {
  fixture: Fixture;
  lang: "en" | "hr";
  web: boolean;
  keys?: KeyInput | undefined;
}): Promise<{
  verdicts: AgentVerdict[];
  consensus: CouncilConsensus;
  sources: Source[];
  usedLiveAi: number;
}> {
  const baseline = buildStatisticalCouncil(input.fixture);
  const keys = input.keys;
  const hasKey = Boolean(keys?.key || keys?.groqKey);

  let agentSnippets: Partial<Record<CouncilAgentId, string>> = {};
  let sources: Source[] = [];
  if (input.web) {
    const scouted = await runPerAgentWebScouting(input.fixture, keys?.searchKey);
    agentSnippets = scouted.snippets;
    sources = scouted.sources;
  }

  if (!hasKey || !keys) {
    const consensus = computeCouncilConsensus(
      baseline,
      input.fixture.home,
      input.fixture.away,
      sources,
    );
    return { verdicts: baseline, consensus, sources, usedLiveAi: 0 };
  }

  const plans = await buildSlotPlans(keys);
  if (!plans.length) {
    const consensus = computeCouncilConsensus(
      baseline,
      input.fixture.home,
      input.fixture.away,
      sources,
    );
    return { verdicts: baseline, consensus, sources, usedLiveAi: 0 };
  }

  // Strict blind panel: each seat gets ONLY its own focused web results and runs in parallel with zero cross-talk.
  const settled = await Promise.allSettled(
    plans.map((slot) => {
      const meta = COUNCIL_AGENTS.find((a) => a.id === slot.agentId);
      const snippet = agentSnippets[slot.agentId] ?? "";
      const dossier = buildDossier(
        input.fixture,
        snippet,
        meta?.defaultFocusEn ?? "Independent football evaluation.",
        input.lang,
      );
      return callSlot(slot, dossier);
    }),
  );

  let usedLiveAi = 0;
  const verdicts: AgentVerdict[] = baseline.map((fallback, idx) => {
    const res = settled[idx];
    const slot = plans[idx];
    if (!res || res.status !== "fulfilled" || !res.value || !slot) return fallback;
    const parsed = parseAgentJson(res.value);
    if (!parsed) return fallback;
    usedLiveAi++;
    return {
      agentId: fallback.agentId,
      modelLabel: slot.label,
      source: "ai",
      outcome: parsed.outcome,
      homeProb: parsed.homeProb,
      drawProb: parsed.drawProb,
      awayProb: parsed.awayProb,
      predictedScore: parsed.predictedScore,
      confidence: parsed.confidence,
      reasoningEn: parsed.reasoning,
      reasoningHr: parsed.reasoning,
      keyFactors: parsed.keyFactors.length ? parsed.keyFactors : fallback.keyFactors,
    };
  });

  const consensus = computeCouncilConsensus(
    verdicts,
    input.fixture.home,
    input.fixture.away,
    sources,
  );
  return { verdicts, consensus, sources, usedLiveAi };
}
