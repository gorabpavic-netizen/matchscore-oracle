const NON_CHAT_GEMINI_RE =
  /(?:^|[-_])(tts|image|imagen|veo|audio|live|robotics|computer|embedding|customtools|aqa|bisociate|transcri|learnlm|medlm)(?:$|[-_])/i;

const INTERNAL_ALIAS_RE = /gemini-helium|gemini-4-|gemini-3\.5-flash-lite/i;

const DEFAULT_PUBLIC_CHAT_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-3-flash-preview",
] as const;

export function cleanGeminiModelId(raw: string): string {
  return raw.trim().replace(/^models\//i, "");
}

export function isGeminiTextChatModel(rawModelId: string): boolean {
  const id = cleanGeminiModelId(rawModelId);
  if (!/^gemini-/i.test(id)) return false;
  if (INTERNAL_ALIAS_RE.test(id)) return false;
  if (NON_CHAT_GEMINI_RE.test(id)) return false;
  return true;
}

export function buildSophiaModelCandidates(preferredModel?: string): string[] {
  const out: string[] = [];
  const push = (raw?: string) => {
    if (!raw) return;
    const id = cleanGeminiModelId(raw);
    if (!isGeminiTextChatModel(id)) return;
    if (!out.includes(id)) out.push(id);
  };

  push(preferredModel);
  for (const m of DEFAULT_PUBLIC_CHAT_MODELS) {
    push(m);
  }
  return out;
}

function scoreDiscoveredChatModel(id: string): number {
  if (/^gemini-2\.5-flash$/i.test(id)) return 100;
  if (/^gemini-2\.5-flash-\d{3}$/i.test(id)) return 95;
  if (/^gemini-2\.5-flash-lite/i.test(id)) return 90;
  if (/^gemini-3(?:\.\d+)?-flash/i.test(id)) return 85;
  if (/^gemini-2\.0-flash$/i.test(id)) return 80;
  if (/^gemini-2\.0-flash-\d{3}$/i.test(id)) return 75;
  if (/^gemini-2\.0-flash-lite/i.test(id)) return 70;
  if (/^gemini-2\.5-pro/i.test(id)) return 65;
  if (/flash/i.test(id) && !/exp/i.test(id)) return 55;
  if (/flash/i.test(id)) return 45;
  if (/pro/i.test(id)) return 35;
  return 10;
}

export function pickDiscoveredGeminiChatModels(
  discoveredModels: string[],
  alreadyTried: string[] = [],
): string[] {
  const triedSet = new Set(alreadyTried.map(cleanGeminiModelId));
  const uniqueValid = Array.from(
    new Set(discoveredModels.map(cleanGeminiModelId).filter(isGeminiTextChatModel)),
  ).filter((id) => !triedSet.has(id));

  return uniqueValid.sort((a, b) => scoreDiscoveredChatModel(b) - scoreDiscoveredChatModel(a));
}

export interface GeminiContentTurn {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

export function normalizeGeminiChatContents(
  messages: Array<{ role: "user" | "assistant"; text: string }>,
): GeminiContentTurn[] {
  const recent = messages
    .slice(-8)
    .map((m) => ({
      role: m.role === "assistant" ? ("model" as const) : ("user" as const),
      text: m.text.trim(),
    }))
    .filter((m) => m.text.length > 0);

  const firstUserIdx = recent.findIndex((m) => m.role === "user");
  const trimmed =
    firstUserIdx >= 0
      ? recent.slice(firstUserIdx)
      : recent.length > 0
        ? [{ role: "user" as const, text: recent[recent.length - 1]!.text }]
        : [];

  const merged: GeminiContentTurn[] = [];
  for (const item of trimmed) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0]!.text = `${prev.parts[0]!.text}\n\n${item.text}`;
    } else {
      merged.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }
  return merged;
}
