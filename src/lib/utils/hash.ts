// Hash utilities — client-side SHA-256 per content fingerprinting.
// Usato per deduplicazione file in patient_documents (vedi migration 20260620120000).
//
// Performance: SHA-256 di un PDF da 10MB = ~50ms in browser (crypto.subtle).

/**
 * Calcola SHA-256 hex (64 caratteri) di un File o Blob.
 * Ritorna stringa lowercase esadecimale.
 */
export async function computeSHA256(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * SHA-256 di una stringa (utile per test e per hash di metadata).
 */
export async function computeSHA256FromString(input: string): Promise<string> {
  const buffer = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}