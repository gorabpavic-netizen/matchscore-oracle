import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bot, Check, Power } from "lucide-react";
import { testAiConnection } from "@/lib/aiAssistant.functions";
import {
  DEFAULT_MODELS,
  KEY_PAGES,
  PROVIDER_NAMES,
  explainAiProblem,
  keyMismatch,
  type AiProvider,
  type AiSettings,
} from "@/lib/aiAssistant";

type Props = {
  settings: AiSettings;
  update: (change: Partial<AiSettings>) => void;
  lang: "en" | "hr";
  onOpen: () => void;
};
export function AiSettingsSection({ settings, update, lang, onOpen }: Props) {
  const hr = lang === "hr";
  const t = (en: string, h: string) => (hr ? h : en);
  const call = useServerFn(testAiConnection);
  const [status, setStatus] = useState("");
  const [works, setWorks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<string[]>([]);

  const test = async () => {
    const wrong = keyMismatch(settings.provider, settings.key, hr);
    if (wrong) {
      setWorks(false);
      setStatus(wrong);
      update({ active: false });
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const r = await call({ data: { provider: settings.provider, key: settings.key } });
      setWorks(!r.problem);
      if (r.problem) {
        setStatus(explainAiProblem(r.problem, hr));
        update({ active: false });
        return;
      }
      setModels(r.models);
      if (r.models.length && !r.models.includes(settings.model)) {
        const preferred = r.freeOnly
          ? (r.models.find((m) => /gemini|deepseek|llama/i.test(m)) ?? r.models[0]!)
          : DEFAULT_MODELS[settings.provider];
        update({ model: r.models.includes(preferred) ? preferred : (r.models[0] ?? preferred) });
      }
      setStatus(
        `${t("Connection successful", "Veza uspješna")}${r.note ? ` · ${r.note}` : ""} · ${r.models.length} ${t("models", "modela")}`,
      );
    } catch {
      setWorks(false);
      setStatus(explainAiProblem("offline", hr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3>
        <Bot size={16} className="mr-1 inline" />
        {t("AI analyst", "AI analitičar")}
      </h3>
      <label className="setting-field">
        {t("Provider", "Pružatelj")}
        <select
          className="rounded-md border border-border bg-card px-3 py-2"
          value={settings.provider}
          onChange={(e) => {
            const provider = e.target.value as AiProvider;
            update({ provider, model: DEFAULT_MODELS[provider], key: "", active: false });
            setWorks(false);
            setModels([]);
            setStatus("");
          }}
        >
          {(Object.keys(PROVIDER_NAMES) as AiProvider[]).map((p) => (
            <option key={p} value={p}>
              {PROVIDER_NAMES[p]}
            </option>
          ))}
        </select>
      </label>
      <label className="setting-field">
        {t("API key", "API ključ")}
        <input
          type="password"
          autoComplete="off"
          value={settings.key}
          onChange={(e) => {
            update({ key: e.target.value.trim(), active: false });
            setWorks(false);
            setStatus("");
          }}
          placeholder={
            settings.provider === "gemini"
              ? t("Paste your Google AI Studio key", "Zalijepite Google AI Studio ključ")
              : t("Paste your OpenRouter key (sk-or-…)", "Zalijepite OpenRouter ključ (sk-or-…)")
          }
        />
      </label>
      {keyMismatch(settings.provider, settings.key, hr) && (
        <p role="alert" className="text-destructive">
          {keyMismatch(settings.provider, settings.key, hr)}
        </p>
      )}
      <p className="muted-copy">
        {t("Get a key at ", "Ključ dobivate na ")}
        <a
          className="text-primary underline"
          href={KEY_PAGES[settings.provider]}
          target="_blank"
          rel="noreferrer"
        >
          {KEY_PAGES[settings.provider].replace("https://", "")}
        </a>
        .{" "}
        {t(
          "It is sent only to that provider, never to Lovable AI, and is not saved in history.",
          "Šalje se samo tom pružatelju, nikad Lovable AI-ju, i ne sprema se u povijest.",
        )}
      </p>
      <label className="setting-field">
        {t("Model", "Model")}
        <input
          list="ai-models"
          value={settings.model}
          onChange={(e) => update({ model: e.target.value.trim() })}
          placeholder={DEFAULT_MODELS[settings.provider]}
        />
        <datalist id="ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <label className="setting-switch">
        <span>
          {t("Search the web (times, line-ups, news)", "Pretraži web (termini, sastavi, vijesti)")}
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.web}
          onChange={(e) => update({ web: e.target.checked })}
        />
      </label>
      <label className="setting-switch">
        <span>{t("Remember the key on this device", "Zapamti ključ na ovom uređaju")}</span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.remember}
          onChange={(e) => update({ remember: e.target.checked })}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          className="subtle-button"
          disabled={!settings.key || busy}
          onClick={() => void test()}
        >
          <Check size={15} />
          {busy ? t("Testing…", "Testiram…") : t("Test connection", "Testiraj vezu")}
        </button>
        {(works || settings.active) && (
          <button
            className="primary-button"
            onClick={() => {
              const active = !settings.active;
              update({ active });
              if (active) onOpen();
            }}
          >
            <Power size={15} />
            {settings.active ? t("Deactivate", "Isključi") : t("Activate", "Aktiviraj")}
          </button>
        )}
      </div>
      {status && <p role="status">{status}</p>}
      {settings.active && (
        <p className="muted-copy">
          ✅ {t("Active", "Aktivno")}: {PROVIDER_NAMES[settings.provider]} · {settings.model}
        </p>
      )}
    </section>
  );
}
