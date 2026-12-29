import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Send, Settings2, Trash2, User } from "lucide-react";
import { askAiAssistant } from "@/lib/aiAssistant.functions";
import { getEspnMatches } from "@/lib/espn.functions";
import {
  MAX_HISTORY,
  MAX_MESSAGE,
  PROVIDER_NAMES,
  TIMEZONE,
  calculatorContext,
  dailySlateContext,
  explainAiProblem,
  fixtureContext,
  isSlateQuestion,
  mentionedFixtures,
  parseReply,
  readChat,
  writeChat,
  type ActiveCalculation,
  type AiSettings,
  type ChatMessage,
  keyMismatch,
} from "@/lib/aiAssistant";
import type { Fixture } from "@/lib/appData";

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

function Reply({ text }: { text: string }) {
  return (
    <div className="space-y-1.5">
      {parseReply(text).map((b, i) => {
        const body = b.parts.map((p, j) =>
          p.bold ? <strong key={j}>{p.text}</strong> : <span key={j}>{p.text}</span>,
        );
        if (b.kind === "heading")
          return (
            <p key={i} className="pt-1 font-semibold text-primary">
              {body}
            </p>
          );
        if (b.kind === "bullet")
          return (
            <p key={i} className="pl-4 -indent-3">
              • {body}
            </p>
          );
        return <p key={i}>{body}</p>;
      })}
    </div>
  );
}

type Props = {
  settings: AiSettings;
  lang: "en" | "hr";
  /** Matches already loaded in the Matches tab, often with full Bet365 odds from API-Football. */
  fixtures: Fixture[];
  /** Match currently analysed in the Calculator tab, if any. */
  activeCalc?: ActiveCalculation | null;
  onSettings: () => void;
};
export function AiChatPanel({ settings, lang, fixtures, activeCalc, onSettings }: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);
  const ask = askAiAssistant;
  const espn = getEspnMatches;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [widget, setWidget] = useState("");
  const [upcoming, setUpcoming] = useState<Fixture[]>([]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages(readChat());
  }, []);
  // Newer browsers return a Promise from scrollIntoView; an effect may only return a clean-up function.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);
  // The next four days of every supported league, so kick-off times come from real data.
  useEffect(() => {
    if (!settings.active) return;
    let live = true;
    espn({ data: { leagueId: 0, date: today(), days: 4, timezone: TIMEZONE } })
      .then((r) => {
        if (live) setUpcoming(r.fixtures);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [settings.active, espn]);
  const known = useMemo(() => {
    const byTeams = new Map<string, Fixture>();
    // API-Football matches win: they carry every Bet365 market.
    for (const f of [...upcoming, ...fixtures])
      byTeams.set(`${f.home}|${f.away}|${f.kickoff.slice(0, 10)}`, f);
    return [...byTeams.values()];
  }, [upcoming, fixtures]);

  const send = async (text: string) => {
    const question = text.trim().slice(0, MAX_MESSAGE);
    if (!question || busy) return;
    const wrong = keyMismatch(settings.provider, settings.key, hr);
    if (wrong) {
      setError(wrong);
      return;
    }
    const next: ChatMessage[] = [...messages, { role: "user", text: question }];
    setMessages(next);
    writeChat(next);
    setDraft("");
    setError("");
    setBusy(true);
    try {
      const mentioned = mentionedFixtures(question, known);
      const blocks = [
        fixtureContext(mentioned),
        !mentioned.length && isSlateQuestion(question) ? dailySlateContext(known, 6) : "",
        calculatorContext(activeCalc),
      ].filter(Boolean);
      const facts = blocks.join("\n\n");
      const turns = next.slice(-MAX_HISTORY).map((m, i, all) => ({
        role: m.role,
        text: i === all.length - 1 && facts ? `${m.text}\n\n${facts}` : m.text,
      }));
      // A history must open with the user's turn.
      while (turns[0]?.role === "assistant") turns.shift();
      const r = await ask({
        data: {
          provider: settings.provider,
          key: settings.key,
          model: settings.model,
          web: settings.web,
          messages: turns,
          ...(settings.provider === "openrouter" && settings.groqKey
            ? { groqKey: settings.groqKey }
            : {}),
          ...(settings.web && settings.searchKey ? { searchKey: settings.searchKey } : {}),
        },
      });
      if (r.problem) {
        setError(explainAiProblem(r.problem, hr, r.detail));
        return;
      }
      const done: ChatMessage[] = [
        ...next,
        {
          role: "assistant",
          text: r.text,
          sources: r.sources,
          ...(r.via ? { via: r.via } : {}),
          ...(r.toolSteps?.length ? { toolSteps: r.toolSteps } : {}),
          ...(r.noArbitrageOk !== undefined ? { noArbitrageOk: r.noArbitrageOk } : {}),
        },
      ];
      setMessages(done);
      writeChat(done);
      setWidget(r.searchWidget);
    } catch {
      setError(explainAiProblem("offline", hr));
    } finally {
      setBusy(false);
    }
  };

  const examples = [
    t(
      "Build me a smart 2–3 leg ticket using unified Top-4 & 0.25× Kelly",
      "Sastavi mi pametan tiket (2–3 para) uz Top-4 klaster i 0,25× Kelly",
    ),
    t(
      "Analyse my Calculator match: BTTS, O2.5/O3.5 heavy-tail and HT/FT",
      "Analiziraj moj meč iz kalkulatora: BTTS, O2.5/O3.5 rep i HT/FT",
    ),
    t(
      "Which weekend matches show high-variance Over 3.5 or card-shock risk?",
      "Koje utakmice za vikend imaju visoki Over 3.5 rep ili rizik kartona?",
    ),
  ];

  return (
    <section className="panel tab-panel">
      <div className="panel-heading">
        <div>
          <h2>
            <Bot size={20} />
            {t("AI analyst", "AI analitičar")}
          </h2>
          <p>
            {t(
              "5-layer quant orchestrator (11×11 matrix + bounded news + no-arbitrage guardrail). 100% free.",
              "5-slojni kvantitativni orkestrator (11×11 matrica + ograničene vijesti + no-arbitrage zaštita). 100 % besplatno.",
            )}
          </p>
        </div>
        <span className="analysis-badge">
          {settings.active
            ? `${PROVIDER_NAMES[settings.provider]} · ${settings.model}`
            : t("OFF", "ISKLJUČEN")}
        </span>
      </div>

      {!settings.active ? (
        <div className="space-y-3 rounded-lg border border-border p-5">
          <p>
            {t(
              "Paste your Google Gemini, OpenRouter or Groq key in Settings, test it and activate the analyst.",
              "Zalijepite Google Gemini, OpenRouter ili Groq ključ u Postavkama, testirajte ga i aktivirajte analitičara.",
            )}
          </p>
          <button className="primary-button" onClick={onSettings}>
            <Settings2 size={15} />
            {t("Open settings", "Otvori postavke")}
          </button>
        </div>
      ) : (
        <>
          <div className="max-h-[60vh] min-h-[280px] space-y-3 overflow-y-auto rounded-lg border border-border p-4">
            {!messages.length && (
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {t(
                    "Hi! I run your question through our unified 11×11 quant engine and bounded live-news checks. Kick-off times are in Zagreb time.",
                    "Bok! Svako pitanje provlačim kroz jedinstvenu 11×11 matricu i ograničenu provjeru vijesti uživo. Termine govorim po zagrebačkom vremenu.",
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {examples.map((e) => (
                    <button key={e} className="subtle-button" onClick={() => void send(e)}>
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`flex gap-2 ${m.role === "user" ? "justify-end" : ""}`}>
                {m.role === "assistant" && <Bot size={18} className="mt-1 shrink-0 text-primary" />}
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed ${
                    m.role === "user" ? "bg-primary/15" : "bg-secondary"
                  }`}
                >
                  {m.role === "assistant" ? (
                    <Reply text={m.text} />
                  ) : (
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  )}
                  {m.role === "assistant" && m.toolSteps?.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
                      {m.toolSteps.map((step, idx) => (
                        <span
                          key={idx}
                          className="rounded bg-background/70 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                        >
                          {step}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {m.sources?.length ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t("Sources", "Izvori")}:{" "}
                      {m.sources.map((s, j) => (
                        <a
                          key={j}
                          className="mr-2 underline"
                          href={s.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {s.title}
                        </a>
                      ))}
                    </p>
                  ) : null}
                  {m.via ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("Answered by", "Odgovorio")}: {m.via}
                    </p>
                  ) : null}
                </div>
                {m.role === "user" && (
                  <User size={18} className="mt-1 shrink-0 text-muted-foreground" />
                )}
              </div>
            ))}
            {busy && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Bot size={18} className="animate-pulse text-primary" />
                {t("Analysing…", "Analiziram…")}
              </p>
            )}
            <div ref={end} />
          </div>
          {widget && (
            <iframe
              title={t("Google search suggestions", "Google prijedlozi pretraživanja")}
              className="h-14 w-full rounded-md border-0"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={`<base target="_blank">${widget}`}
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <textarea
              aria-label={t("Message", "Poruka")}
              className="min-h-[48px] flex-1 resize-y rounded-md border border-border bg-card px-3 py-2 text-sm"
              value={draft}
              maxLength={MAX_MESSAGE}
              placeholder={t("Write a message…", "Napiši poruku…")}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(draft);
                }
              }}
            />
            <button className="primary-button" type="submit" disabled={busy || !draft.trim()}>
              <Send size={15} />
              {t("Send", "Pošalji")}
            </button>
          </form>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {t(
                "No prediction is certain. Bet only what you can afford to lose.",
                "Nijedna prognoza nije sigurna. Kladite se samo s onim što si možete priuštiti izgubiti.",
              )}
            </span>
            {messages.length > 0 && (
              <button
                className="flex items-center gap-1 underline"
                onClick={() => {
                  setMessages([]);
                  writeChat([]);
                  setWidget("");
                }}
              >
                <Trash2 size={12} />
                {t("New chat", "Novi razgovor")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
