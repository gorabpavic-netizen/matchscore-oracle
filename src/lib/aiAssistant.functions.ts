import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { MAX_HISTORY, MAX_MESSAGE } from "./aiAssistant";
import { askAi, testAi } from "./aiAssistant.server";
import { testSearchKey } from "./webSearch.server";

// Like API-Football, these hold no secret and store nothing: each call only forwards the
// visitor's own Gemini, OpenRouter or Groq key, so the app's own AI credits are never used.
const provider = z.enum(["gemini", "openrouter", "groq"]);
const key = z
  .string()
  .trim()
  .regex(/^[\w.-]{20,300}$/);
const model = z
  .string()
  .trim()
  .regex(/^[\w.:/~-]{2,120}$/);

export const testAiConnection = createServerFn({ method: "POST" })
  .inputValidator(z.object({ provider, key }))
  .handler(async ({ data }) => testAi(data.provider, data.key));

export const askAiAssistant = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      provider,
      key,
      model,
      web: z.boolean(),
      groqKey: key.optional(),
      searchKey: key.optional(),
      messages: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            // The last message may carry the app's match data on top of what the user typed.
            text: z
              .string()
              .min(1)
              .max(MAX_MESSAGE * 4),
          }),
        )
        .min(1)
        .max(MAX_HISTORY),
    }),
  )
  .handler(async ({ data }) => askAi(data));

export const testWebSearch = createServerFn({ method: "POST" })
  .inputValidator(z.object({ key }))
  .handler(async ({ data }) => testSearchKey(data.key));
