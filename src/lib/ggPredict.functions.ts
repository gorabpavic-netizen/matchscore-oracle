import type {
  GgBasketballResponse,
  GgConsensusInput,
  GgConsensusResponse,
  GgSlipScanResponse,
} from "./ggPredict.server";
import type { GgLangCode } from "./ggPredictEngine";
import { postRpc } from "./rpc";

export async function runGgConsensus(payload: {
  data: GgConsensusInput;
}): Promise<GgConsensusResponse> {
  return postRpc("/api/gg-consensus", payload.data);
}

export async function scanGgBetSlip(payload: {
  data: {
    imageBase64: string;
    mimeType: "image/png" | "image/jpeg" | "image/webp";
    lang: GgLangCode;
    userApiKey?: string | undefined;
  };
}): Promise<GgSlipScanResponse> {
  return postRpc("/api/gg-scan-slip", payload.data);
}

export async function getGgBasketballLive(): Promise<GgBasketballResponse> {
  return postRpc("/api/gg-basketball", {});
}
