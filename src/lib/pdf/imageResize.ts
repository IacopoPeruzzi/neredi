// T5.13 — Ridimensiona una foto/scansione prima di mandarla alla visione: una foto da 8 MB e 4000 px non legge meglio di una da 2048 px,
// ma costa banda, tempo e token. Si applica UNA volta e la stessa immagine serve sia alla trascrizione sia al riallegato.
// Mai peggiorare: immagine già piccola, formato non decodificabile o qualunque errore → si restituisce l'originale.

export const IMAGE_MAX_SIDE = 2048;
export const IMAGE_MAX_B64_CHARS = 2_000_000; // ≈ 1,5 MB: sotto questa soglia e dentro il lato massimo non si tocca
const JPEG_QUALITY = 0.85;

export interface InlineImage {
  mimeType: string;
  data: string;
}

/** Dimensioni che stanno dentro `max` sul lato lungo, senza ingrandire. */
export function fitWithin(width: number, height: number, max: number = IMAGE_MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const k = max / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

// Trascrizione e riallegato dello stesso file chiedono la stessa riduzione: si ricorda solo l'ultima, per non decodificarla due volte.
// ponytail: ricorda solo l'ULTIMA immagine, con più file analizzati in parallelo può decodificare più volte, upgrade: una piccola cache per id file se l'analisi parallela diventa comune.
let last: { src: string; out: Promise<InlineImage> } | null = null;

export function downscaleImage(img: InlineImage): Promise<InlineImage> {
  if (last?.src !== img.data) last = { src: img.data, out: resize(img) };
  return last.out;
}

async function resize(img: InlineImage): Promise<InlineImage> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return img;
  let bitmap: ImageBitmap | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    const bin = atob(img.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    bitmap = await createImageBitmap(new Blob([bytes], { type: img.mimeType }));
    const small = Math.max(bitmap.width, bitmap.height) <= IMAGE_MAX_SIDE;
    if (small && img.data.length <= IMAGE_MAX_B64_CHARS) return img;
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return img;
    ctx.fillStyle = "#fff"; // PNG con trasparenza: sfondo bianco, non nero, nel JPEG
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const url = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const data = url.slice(url.indexOf(",") + 1);
    // Il risultato deve davvero pesare meno: altrimenti (immagine già compressa) si tiene l'originale.
    return data && data.length < img.data.length ? { mimeType: "image/jpeg", data } : img;
  } catch {
    return img;
  } finally {
    bitmap?.close?.();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
