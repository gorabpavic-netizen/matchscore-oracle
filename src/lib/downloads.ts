import type { Prediction } from "./calculationEngine";
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function shareImage(
  result: Prediction,
  home: string,
  away: string,
  hr: boolean,
  details: boolean,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image unavailable");
  const gradient = ctx.createLinearGradient(0, 0, 1200, 630);
  gradient.addColorStop(0, "#0a0f1a");
  gradient.addColorStop(1, "#16453e");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1200, 630);
  ctx.strokeStyle = "#00d4aa";
  ctx.lineWidth = 3;
  ctx.strokeRect(35, 35, 1130, 560);
  ctx.fillStyle = "#00d4aa";
  ctx.font = "bold 32px sans-serif";
  ctx.fillText("ScoreOracle", 70, 100);
  ctx.fillStyle = "#ffffff";
  ctx.font = "28px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`${home}  vs  ${away}`, 600, 190, 1050);
  ctx.font = "bold 150px monospace";
  ctx.fillStyle = "#ffd700";
  ctx.fillText(`${result.predictedScore.home} - ${result.predictedScore.away}`, 600, 375);
  ctx.fillStyle = "#00d4aa";
  ctx.font = "26px sans-serif";
  if (details)
    ctx.fillText(
      `${hr ? "Pouzdanost podataka" : "Data confidence"}: ${result.confidence}% · ${hr ? "Vjerojatnost rezultata" : "Score probability"}: ${(result.predictedScore.probability * 100).toFixed(1)}%`,
      600,
      450,
    );
  ctx.font = "19px sans-serif";
  ctx.fillStyle = "#aabdb9";
  ctx.fillText(
    hr ? "Statistička procjena, ne jamstvo." : "Statistical estimate, not a guarantee.",
    600,
    550,
  );
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Image failed"))), "image/png"),
  );
  const file = new File([blob], "scoreoracle-prediction.png", { type: "image/png" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "ScoreOracle" });
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
  }
  downloadBlob(blob, "scoreoracle-prediction.png");
}
