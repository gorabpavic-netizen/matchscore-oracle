import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, MicOff, Send, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { askSophia } from "../api";
import type { SophiaTurn, TotalixMatchItem } from "../model/types";

interface Props {
  lang: "en" | "hr";
  match: TotalixMatchItem;
  externalPrompt: { id: number; text: string } | null;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript?: string }>>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function SophiaChatPanel({ lang, match, externalPrompt }: Props) {
  const t = (en: string, hr: string) => (lang === "hr" ? hr : en);

  const buildWelcomeTurn = (m: TotalixMatchItem): SophiaTurn => {
    const p = m.prediction;
    const textHr = `Bok, ja sam Sophia. Za ${m.home.name} – ${m.away.name} (${m.phase === "live" ? "uživo" : m.phase === "postmatch" ? "nakon susreta" : "prije utakmice"}) model iz ${p.monteCarloTrials.toLocaleString()} simulacija daje 1X2 raspodjelu ${Math.round(p.threeWay.homeWin * 100)}% / ${Math.round(p.threeWay.draw * 100)}% / ${Math.round(p.threeWay.awayWin * 100)}%, najvjerojatniji rezultat ${p.mostLikelyScore.score} (${(p.mostLikelyScore.probBlended * 100).toFixed(1)}%) i ${p.lambdaTotalCorners.toFixed(1)} očekivanih kornera. Pitaj me ili drži mikrofon za glasovno pitanje.`;
    const textEn = `Hi, I'm Sophia. For ${m.home.name} vs ${m.away.name} (${m.phase}), ${p.monteCarloTrials.toLocaleString()} simulations produce a ${Math.round(p.threeWay.homeWin * 100)}% / ${Math.round(p.threeWay.draw * 100)}% / ${Math.round(p.threeWay.awayWin * 100)}% split, top score ${p.mostLikelyScore.score} (${(p.mostLikelyScore.probBlended * 100).toFixed(1)}%), and ${p.lambdaTotalCorners.toFixed(1)} expected corners. Type a question or hold the mic to talk.`;
    return {
      role: "assistant",
      text: lang === "hr" ? textHr : textEn,
      timestampIso: new Date().toISOString(),
    };
  };

  const [turns, setTurns] = useState<SophiaTurn[]>(() => [buildWelcomeTurn(match)]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [holdingMic, setHoldingMic] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastExternalIdRef = useRef<number>(0);

  useEffect(() => {
    setTurns([buildWelcomeTurn(match)]);
    setErrorMsg("");
    setInput("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id, lang]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns, busy]);

  const speakText = (text: string) => {
    if (!ttsEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang === "hr" ? "hr-HR" : "en-US";
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis errors on restricted platforms
    }
  };

  const sendQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || busy) return;
    setErrorMsg("");
    setInput("");
    const userTurn: SophiaTurn = {
      role: "user",
      text: q,
      timestampIso: new Date().toISOString(),
    };
    const nextTurns = [...turns, userTurn];
    setTurns(nextTurns);
    setBusy(true);
    try {
      const reply = await askSophia({
        match,
        messages: nextTurns.map((x) => ({ role: x.role, text: x.text })),
        lang,
      });
      setTurns((prev) => [...prev, reply]);
      speakText(reply.text);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t("Sophia could not respond.", "Sophia trenutačno nije dostupna.");
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (externalPrompt && externalPrompt.id !== lastExternalIdRef.current) {
      lastExternalIdRef.current = externalPrompt.id;
      void sendQuestion(externalPrompt.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalPrompt]);

  const startHoldToTalk = () => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      toast.info(
        t(
          "Voice input requires a browser with Web Speech API (Chrome/Android). Type your question below.",
          "Glasovni unos traži preglednik s Web Speech API podrškom (Chrome/Android). Upišite pitanje ispod.",
        ),
      );
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = lang === "hr" ? "hr-HR" : "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? "";
        if (transcript) {
          void sendQuestion(transcript);
        }
      };
      rec.onerror = () => {
        setHoldingMic(false);
        toast.error(t("Microphone permission unavailable.", "Pristup mikrofonu nije dostupan."));
      };
      rec.onend = () => {
        setHoldingMic(false);
      };
      recognitionRef.current = rec;
      setHoldingMic(true);
      rec.start();
    } catch {
      setHoldingMic(false);
    }
  };

  const stopHoldToTalk = () => {
    if (!holdingMic) return;
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors
    }
    setHoldingMic(false);
  };

  const quickPrompts =
    lang === "hr"
      ? [
          "Objasni 1X2 postotke i glavne razloge",
          "Zašto je najvjerojatniji taj točan rezultat?",
          "Kakav je ritam golova i kornera?",
          "Gdje vidiš najveći rizik na ovoj utakmici?",
        ]
      : [
          "Explain the 1X2 split and key drivers",
          "Why does that exact score lead the grid?",
          "Break down Goal Flow and Corner Volume",
          "Where is the main upset or variance risk?",
        ];

  return (
    <section className="rounded-xl border border-border bg-card/85 p-4 flex flex-col gap-3 xl:sticky xl:top-20">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3">
        <div>
          <h3 className="text-base font-bold text-foreground">
            {t("Sophia — AI Match Analyst", "Sophia — AI Analitičarka")}
          </h3>
          <p className="text-[11px] text-muted-foreground">
            {t(
              "Conversational & Hold-to-Talk explanations · Free Premium",
              "Chat i glasovno objašnjenje brojeva (Drži za govor) · Free Premium",
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            const next = !ttsEnabled;
            setTtsEnabled(next);
            if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
              window.speechSynthesis.cancel();
            }
          }}
          aria-label={t("Toggle voice output", "Uključi/isključi glasovni odgovor")}
          className={`rounded-lg border p-2 text-xs transition ${
            ttsEnabled
              ? "border-primary bg-primary/15 text-primary"
              : "border-border bg-background text-muted-foreground hover:text-foreground"
          }`}
        >
          {ttsEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
      </div>

      {/* Quick Follow-Up Questions */}
      <div className="flex flex-wrap gap-1.5">
        {quickPrompts.map((q) => (
          <button
            key={q}
            type="button"
            disabled={busy}
            onClick={() => void sendQuestion(q)}
            className="rounded-lg border border-border bg-background/60 px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-primary/50 transition text-left"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Conversation History */}
      <div
        ref={scrollRef}
        className="min-h-[200px] max-h-[380px] overflow-y-auto space-y-2.5 pr-1 text-xs"
      >
        {turns.map((turn, idx) => (
          <div
            key={`${idx}-${turn.timestampIso}`}
            className={`rounded-lg p-3 leading-relaxed ${
              turn.role === "user"
                ? "bg-primary/15 text-foreground ml-6 border border-primary/25"
                : "bg-background/70 text-foreground mr-4 border border-border/60"
            }`}
          >
            <div className="text-[11px] font-bold text-muted-foreground mb-1">
              {turn.role === "user" ? t("You", "Vi") : "Sophia AI"}
            </div>
            <p className="whitespace-pre-wrap">{turn.text}</p>
          </div>
        ))}

        {busy && (
          <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-background/70 p-3 mr-4 text-xs text-muted-foreground">
            <Loader2 size={14} className="animate-spin text-primary" />
            {t("Sophia is analyzing match metrics...", "Sophia analizira statistiku utakmice...")}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Input Form + Hold-to-Talk Voice Button */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="flex items-center gap-2 pt-2 border-t border-border/60"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            match.phase === "live"
              ? t(
                  "Ask Sophia about live tempo & momentum...",
                  "Pitaj Sophiju o tijeku utakmice uživo...",
                )
              : t("Ask Sophia a follow-up question...", "Postavi potpitanje Sophiji...")
          }
          className="flex-1 min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
        />
        <button
          type="button"
          onPointerDown={startHoldToTalk}
          onPointerUp={stopHoldToTalk}
          onPointerLeave={stopHoldToTalk}
          onPointerCancel={stopHoldToTalk}
          aria-label={t("Hold to talk", "Drži za govor")}
          title={t("Hold to talk", "Drži za govor")}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition whitespace-nowrap shrink-0 select-none ${
            holdingMic
              ? "border-rose-500 bg-rose-500/20 text-rose-300"
              : "border-border bg-background text-foreground hover:border-primary/50"
          }`}
        >
          {holdingMic ? <Mic size={14} /> : <MicOff size={14} />}
          <span className="hidden sm:inline">
            {holdingMic ? t("Listening...", "Slušam...") : t("Hold to talk", "Drži za govor")}
          </span>
        </button>
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label={t("Send message", "Pošalji poruku")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-45 whitespace-nowrap shrink-0"
        >
          <Send size={13} />
          {t("Ask", "Pitaj")}
        </button>
      </form>

      <p className="text-[11px] text-muted-foreground leading-relaxed">
        {t(
          "Analytical probabilities & Sophia insights do not guarantee real outcomes. Live ESPN stats may have a brief delay.",
          "Statističke vjerojatnosti i analize Sophije ne garantiraju ishod. Podaci uživo s ESPN-a mogu imati kratko kašnjenje.",
        )}
      </p>
    </section>
  );
}
