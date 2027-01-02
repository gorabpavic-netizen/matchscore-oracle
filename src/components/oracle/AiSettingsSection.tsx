import { useState } from "react";
import { BookmarkCheck, Bot, Check, Power, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { testAiConnection, testWebSearch } from "@/lib/aiAssistant.functions";
import {
  DEFAULT_MODELS,
  KEY_PAGES,
  PROVIDER_NAMES,
  SEARCH_KEY_PAGE,
  clearStoredAiKeys,
  explainAiProblem,
  keyMismatch,
  writeAiSettings,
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
  const call = testAiConnection;
  const [status, setStatus] = useState("");
  const [works, setWorks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [groqStatus, setGroqStatus] = useState("");
  const [groqBusy, setGroqBusy] = useState(false);
  const searchCall = testWebSearch;
  const [searchStatus, setSearchStatus] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const testSearch = async () => {
    setSearchBusy(true);
    setSearchStatus("");
    try {
      const r = await searchCall({ data: { key: settings.searchKey } });
      setSearchStatus(
        r.ok
          ? t("Internet search works", "Pretraživanje interneta radi")
          : r.problem === "key"
            ? t("Tavily does not accept this key.", "Tavily ne prihvaća ovaj ključ.")
            : t(
                "Tavily's free monthly searches are used up or it is unreachable; the free search without a key is used.",
                "Tavilyjeve besplatne mjesečne pretrage su potrošene ili nije dostupan; koristi se besplatna pretraga bez ključa.",
              ),
      );
    } catch {
      setSearchStatus(explainAiProblem("offline", hr));
    } finally {
      setSearchBusy(false);
    }
  };

  const testGroq = async () => {
    const wrong = keyMismatch("groq", settings.groqKey, hr);
    if (wrong) {
      setGroqStatus(wrong);
      return;
    }
    setGroqBusy(true);
    setGroqStatus("");
    try {
      const r = await call({ data: { provider: "groq", key: settings.groqKey } });
      setGroqStatus(
        r.problem
          ? explainAiProblem(r.problem, hr)
          : `${t("Groq key works", "Groq ključ radi")} · ${r.models.length} ${t("models", "modela")}`,
      );
    } catch {
      setGroqStatus(explainAiProblem("offline", hr));
    } finally {
      setGroqBusy(false);
    }
  };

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
        const preferred = r.freeOnly ? "openrouter/free" : DEFAULT_MODELS[settings.provider];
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
              : settings.provider === "groq"
                ? t("Paste your Groq key (gsk_…)", "Zalijepite Groq ključ (gsk_…)")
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
          "It is sent only to that provider and is not saved in history.",
          "Šalje se samo tom pružatelju i ne sprema se u povijest.",
        )}
      </p>
      {settings.provider === "openrouter" && (
        <div className="space-y-2">
          <label className="setting-field">
            {t(
              "Groq key, backup when OpenRouter's free limit runs out (optional)",
              "Groq ključ, rezerva kad OpenRouter potroši besplatni limit (nije obavezno)",
            )}
            <input
              type="password"
              autoComplete="off"
              value={settings.groqKey}
              onChange={(e) => {
                update({ groqKey: e.target.value.trim() });
                setGroqStatus("");
              }}
              placeholder={t("Paste your Groq key (gsk_…)", "Zalijepite Groq ključ (gsk_…)")}
            />
          </label>
          <p className="muted-copy">
            {t("Free key, no card: ", "Besplatan ključ, bez kartice: ")}
            <a
              className="text-primary underline"
              href={KEY_PAGES.groq}
              target="_blank"
              rel="noreferrer"
            >
              {KEY_PAGES.groq.replace("https://", "")}
            </a>
          </p>
          {settings.groqKey && (
            <button className="subtle-button" disabled={groqBusy} onClick={() => void testGroq()}>
              <Check size={15} />
              {groqBusy ? t("Testing…", "Testiram…") : t("Test Groq key", "Testiraj Groq ključ")}
            </button>
          )}
          {groqStatus && <p role="status">{groqStatus}</p>}
        </div>
      )}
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
          {t(
            "Internet access (times, line-ups, news, odds)",
            "Pristup internetu (termini, sastavi, vijesti, kvote)",
          )}
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={settings.web}
          onChange={(e) => update({ web: e.target.checked })}
        />
      </label>
      {settings.web && (
        <div className="space-y-2">
          <label className="setting-field">
            {t(
              "Tavily key for better internet search (optional, free)",
              "Tavily ključ za bolje pretraživanje interneta (nije obavezno, besplatno)",
            )}
            <input
              type="password"
              autoComplete="off"
              value={settings.searchKey}
              onChange={(e) => {
                update({ searchKey: e.target.value.trim() });
                setSearchStatus("");
              }}
              placeholder={t("Paste your Tavily key (tvly-…)", "Zalijepite Tavily ključ (tvly-…)")}
            />
          </label>
          <p className="muted-copy">
            {t(
              "Without it the chat searches DuckDuckGo, which sometimes blocks requests. 1,000 free searches a month, no card: ",
              "Bez njega chat pretražuje DuckDuckGo, koji ponekad blokira upite. 1.000 besplatnih pretraga mjesečno, bez kartice: ",
            )}
            <a
              className="text-primary underline"
              href={SEARCH_KEY_PAGE}
              target="_blank"
              rel="noreferrer"
            >
              app.tavily.com
            </a>
          </p>
          {settings.searchKey && (
            <button
              className="subtle-button"
              disabled={searchBusy}
              onClick={() => void testSearch()}
            >
              <Check size={15} />
              {searchBusy
                ? t("Testing…", "Testiram…")
                : t("Test internet search", "Testiraj pretraživanje")}
            </button>
          )}
          {searchStatus && <p role="status">{searchStatus}</p>}
        </div>
      )}
      <label className="setting-switch">
        <span>
          {t(
            "Remember the keys permanently on this device",
            "Trajno zapamti ključeve na ovom uređaju",
          )}
        </span>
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
        <button
          type="button"
          className="subtle-button"
          disabled={!settings.key && !settings.groqKey && !settings.searchKey}
          onClick={() => {
            const next: AiSettings = {
              ...settings,
              remember: true,
              active: Boolean(settings.key) || settings.active,
            };
            update(next);
            writeAiSettings(next);
            toast.success(
              t(
                "AI keys saved permanently on this device.",
                "AI ključevi su trajno spremljeni na ovom uređaju.",
              ),
            );
          }}
        >
          <BookmarkCheck size={15} />
          {t("Save keys permanently", "Spremi ključeve trajno")}
        </button>
        {(settings.key || settings.groqKey || settings.searchKey) && (
          <button
            type="button"
            className="subtle-button"
            onClick={() => {
              clearStoredAiKeys();
              update({ key: "", groqKey: "", searchKey: "", active: false });
              setWorks(false);
              setStatus("");
              setGroqStatus("");
              setSearchStatus("");
              toast.info(t("Saved AI keys deleted.", "Spremljeni AI ključevi su obrisani."));
            }}
          >
            <Trash2 size={15} />
            {t("Delete keys", "Obriši ključeve")}
          </button>
        )}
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
