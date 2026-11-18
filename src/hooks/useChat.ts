// Hook: chat AI — gestione messaggi, chiamate Gemini (via ai-proxy + rag-search edge functions).
// Conversazione con memoria, citation, feedback.

import { createNameMask } from "@/lib/privacy/patientName";
import { useStable } from "./useStable";
import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { supabase, SUPABASE_URL } from "@/integrations/supabase/external";
import { generateId } from "@/lib/utils/ids";
import { preprocessCitations } from "@/lib/chat/citations";
import { formatMD } from "@/lib/chat/markdown";
import { buildSystemPrompt } from "@/lib/ai/prompts";
import { buildWikiContextMessage } from "@/lib/rag/wikiContext";
import { eligibleDocuments, isEligible, exclusionNotes, itemsForModel } from "@/lib/utils/analyses";
import { formatItalianDateTime, toSortableDate } from "@/lib/utils/format";
import type {
  Message,
  DocumentAnalysis,
  FileData,
  LibraryItem,
  RagInfo,
  GroundingSource,
} from "@/types";

// Esito di una singola chiamata ad ai-proxy (vedi callAi in sendMessage).
// Non è una discriminated union: con strictNullChecks:false (tsconfig del
// progetto) il narrowing sul discriminante non funziona; campi opzionali e
// guardia esplicita su `ok`.
interface AiCallResult {
  ok: boolean;
  text?: string;
  sources?: GroundingSource[];
  retryable?: boolean;
}

export function useChat(
  model: string,
  files: FileData[],
  allDocumentsData: DocumentAnalysis[],
  libraryItems: LibraryItem[],
  patientId: string | null,
  // Sessione aperta (con la sua "epoca") e gestore delle risposte "orfane": una richiesta partita in una sessione che nel
  // frattempo è stata chiusa non può entrare nella chat corrente, ma la risposta non va persa: arriva a `onOrphanReply`
  // con la sessione di ORIGINE (id + epoca catturati all'avvio), che decide dove salvarla.
  sessionOpts?: {
    getSession: () => { id: string | null; epoch: number };
    onOrphanReply?: (origin: { id: string; epoch: number }, reply: Message) => void;
  },
  // Nome del paziente scritto dal fisioterapista e suo ID: nel testo inviato all'AI il nome diventa «[PAZIENTE_<ID>]» (src/lib/privacy/patientName.ts).
  // `clinicalRecord`: riepilogo della cartella clinica SENZA identificativi (clinicalRecordForModel); null/assente = cartella vuota.
  patient?: { name?: string | null; code?: string | null; clinicalRecord?: string | null },
) {
  // D2/T6.1: nel ragionamento entrano SOLO i documenti validati; uno appena aggiunto (o rimesso in revisione) resta fuori, anche dai
  // passaggi del RAG, finché non lo si valida. I documenti esclusi dal fisioterapista portano solo la sua nota.
  const documentsData = useMemo(() => eligibleDocuments(allDocumentsData), [allDocumentsData]);
  const notEligibleIds = useMemo(() => new Set(allDocumentsData.filter((d) => !isEligible(d)).map((d) => d.fileId)), [allDocumentsData]);
  const sessionOptsRef = useRef(sessionOpts);
  sessionOptsRef.current = sessionOpts;
  const realNamesRef = useRef(new Map<string, string>()); // nome vero dei file per id (documenti di altre sessioni): una lettura per documento nuovo
  const identityRef = useRef(patient);
  identityRef.current = patient;
  const [messages, setMessages] = useState<Message[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [progress, setProgress] = useState("");
  // "Contesto di conversazione": cambia quando la chat viene sostituita dall'esterno (ripristino di una sessione,
  // import, nuova conversazione) o cambia il paziente. Una richiesta in volo lo cattura all'inizio e, se al termine
  // è cambiato, la sua risposta viene SCARTATA: non deve finire nella chat di un altro paziente (né essere salvata
  // nella sua sessione). Una risposta riuscita di una sessione ancora esistente non va persa: arriva a `onOrphanReply`, che la
  // scrive nella sessione di origine.
  const ctxRef = useRef(0);
  const resetContext = useCallback(() => {
    ctxRef.current++;
    // La nuova chat non deve restare bloccata dall'attesa della vecchia richiesta.
    setIsProcessing(false);
    setThinking(false);
    setProgress("");
  }, []);
  const patientRef = useRef(patientId);
  useEffect(() => {
    if (patientRef.current !== patientId) {
      patientRef.current = patientId;
      resetContext();
    }
  }, [patientId, resetContext]);
  // Setter esposto all'esterno: sostituire la conversazione cambia il contesto. Quelli interni (aggiunta di una
  // risposta, nota di sistema, rigenerazione) usano `setMessages` direttamente e non lo cambiano.
  const replaceMessages = useCallback(
    (value: Message[] | ((prev: Message[]) => Message[])) => {
      resetContext();
      setMessages(value);
      // Conversazione sostituita (ripristino/import): la baseline dei documenti «visti» riparte vuota; chi sostituisce
      // dichiara poi i documenti che ne fanno parte con `seedSeenDocs` (C-1).
      seenDocIdsRef.current = new Set();
    },
    [resetContext],
  );
  // Quando true, abilita il grounding Google Search per il prossimo messaggio.
  const [webSearch, setWebSearch] = useState(false);
  // fileId dei documenti già presenti nei turni precedenti. Serve a marcare i documenti
  // caricati A CONVERSAZIONE IN CORSO (non nel set iniziale): il modello li tratta come
  // informazione nuova che può ribaltare quanto detto prima (contrasto al bias di ancoraggio). Ref e non state: non deve triggerare re-render.
  const seenDocIdsRef = useRef<Set<string>>(new Set());

  // Invia messaggio al modello. `historyOverride`: la cronologia ESPLICITA da usare al posto di `messages` (la rigenerazione la
  // costruisce senza la risposta e la domanda da sostituire: `messages` della closure è quello del render precedente).
  const sendMessage = useCallback(
    async (text: string, historyOverride?: Message[]) => {
      if (!text.trim() || isProcessing) return;
      const history = historyOverride ?? messages;
      const ctx = ctxRef.current;
      const origin = sessionOptsRef.current?.getSession() ?? null; // sessione (id + epoca) in cui parte la richiesta
      const live = () => ctxRef.current === ctx; // false se nel frattempo è cambiata la conversazione/il paziente
      const sessionNames = [...files.map((f) => f.name), ...allDocumentsData.map((d) => d.fileName)];
      const who = identityRef.current; // nome e ID del paziente di QUESTA richiesta: fissati qui, prima di qualunque attesa (anche quando la maschera si rifà)
      const makeMask = () => createNameMask(who?.name, { code: who?.code, knownNames: [...sessionNames, ...realNamesRef.current.values()] });
      let nameMask = makeMask(); // il paziente di QUESTA richiesta, catturato all'invio; si rifà se si scoprono nomi di file di altre sessioni
      // Nome vero del file per id: l'indice porta il nome mascherato, e due file diversi possono averne uno uguale; l'id non è ambiguo.
      const nameById = new Map<string, string>([...files.map((f): [string, string] => [f.id, f.name]), ...allDocumentsData.map((d): [string, string] => [d.fileId, d.fileName])]);
      setIsProcessing(true);
      setThinking(true);
      setProgress("Analisi in corso...");

      const userMsg: Message = { role: "user", text };
      setMessages((prev) => [...prev, userMsg]);

      try {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token || "";

        const promptCtx = { documentsData };

        // Costruisci contents per Gemini. Filtra i messaggi senza testo (guardia).
        const contents = [
          ...history
            .filter((m) => m.text)
            .map((m) => ({
              role: m.role,
              parts: [{ text: m.text }],
            })),
          { role: "user", parts: [{ text }] },
        ];

        // RAG: recupera i chunk più rilevanti per la query dai documenti del paziente
        // (ricerca ibrida pgvector + full-text via edge function rag-search). Se restituisce
        // chunk, li iniettiamo come contesto prioritario (allineato a didi_allcloud_cloudflare).
        // `ragInfo` traccia l'esito per dare feedback visibile all'utente nel messaggio.
        let ragContextText = "";
        let ragInfo: RagInfo = { status: "off", count: 0 };
        // Nome file (lowercase) -> pagina del chunk più rilevante (i chunk sono già
        // ranked per score RRF: il primo per documento è il più pertinente). Dato
        // strutturato dal retrieval, usato per far aprire le citazioni cliccabili
        // alla pagina giusta invece che sempre a pagina 1.
        const citationPages: Record<string, number> = {};
        const chunkPages: Record<string, Array<[number, number]>> = {}; // intervalli di pagine dei chunk dati al modello, per fidarsi della pagina che cita
        // Documenti (id) per nome: se due documenti diversi hanno lo stesso nome, la pagina del chunk non si può attribuire a
        // nessuno dei due (T4.7) e il link si genera senza pagina invece di aprire quella sbagliata.
        const idsByName = new Map<string, Set<string>>();
        // Wiki di riferimento (Fase 6b): al massimo 3 chunk pertinenti, già filtrati per soglia da rag-search sulla STESSA query incorporata.
        let wikiContextText: string | null = null;
        if (patientId) {
          if (live()) setProgress("Ricerca nei documenti (RAG)...");
          try {
            const ragResp = await fetch(`${SUPABASE_URL}/functions/v1/rag-search`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ query: nameMask ? nameMask.mask(text) : text, patientId, topK: 30, topN: 8, includeWiki: true }),
            });
            if (ragResp.ok) {
              const ragData = await ragResp.json();
              type RagChunk = { content?: string; documentId?: string; documentName?: string; pageStart?: number; pageEnd?: number };
              const eligible: RagChunk[] = (ragData?.chunks ?? []).filter((c: { documentId?: string }) => !c.documentId || !notEligibleIds.has(c.documentId));
              // L'indice porta il nome del file mascherato (indicizzato con la maschera): qui torna il nome VERO, perché le citazioni lo cercano. Per id: quello
              // della sessione, altrimenti quello già visto, altrimenti UNA lettura dell'archivio (id e nome, solo i documenti nuovi di questo paziente).
              let chunks: RagChunk[] = eligible;
              if (nameMask) {
                const unknown = [...new Set(eligible.map((c) => c.documentId).filter((id): id is string => !!id && !nameById.has(id) && !realNamesRef.current.has(id)))];
                if (unknown.length > 0) {
                  const { data: rows } = await supabase.from("patient_documents").select("id, file_name").eq("patient_id", patientId).in("id", unknown);
                  for (const r of (rows ?? []) as Array<{ id: string; file_name: string | null }>) if (r.file_name) realNamesRef.current.set(r.id, r.file_name);
                  nameMask = makeMask(); // ora la risposta può rimettere IDENTICO anche il nome di questi file
                }
                // Un documento di cui non si conosce il nome vero (lettura fallita) non entra in questo messaggio: meglio senza che con un nome inventato; si riprova al prossimo.
                const known = new Set([...sessionNames, ...realNamesRef.current.values()]);
                chunks = eligible.flatMap((c): RagChunk[] => {
                  if (!c.documentName) return [c];
                  const real = c.documentId ? (nameById.get(c.documentId) ?? realNamesRef.current.get(c.documentId)) : undefined;
                  if (real) return [{ ...c, documentName: real }];
                  const back = nameMask.unmask(c.documentName);
                  if (back === c.documentName) return [c]; // senza segnaposto è già il nome vero (indicizzato prima della maschera)
                  return known.has(back) ? [{ ...c, documentName: back }] : []; // ripristinato in modo esatto su un file noto; altrimenti sarebbe un nome inventato
                });
              }
              const wiki: Array<{ articleTitle?: string; content?: string }> = Array.isArray(ragData?.wikiChunks) ? ragData.wikiChunks : [];
              wikiContextText = buildWikiContextMessage(wiki);
              const sources = Array.from(
                new Set(chunks.map((c) => c.documentName).filter(Boolean) as string[]),
              );
              if (chunks.length > 0) {
                ragContextText = chunks
                  .map((c) => {
                    const loc = c.pageStart ? ` (pag. ${c.pageStart}${c.pageEnd && c.pageEnd !== c.pageStart ? `-${c.pageEnd}` : ""})` : "";
                    return `[${c.documentName || "Documento"}${loc}]\n${c.content || ""}`;
                  })
                  .join("\n\n---\n\n");
                for (const c of chunks) {
                  const key = c.documentName?.toLowerCase();
                  if (key && c.documentId) idsByName.set(key, (idsByName.get(key) ?? new Set()).add(c.documentId));
                  if (key && c.pageStart && !(key in citationPages)) {
                    citationPages[key] = c.pageStart;
                  }
                  if (key && c.pageStart) (chunkPages[key] ??= []).push([c.pageStart, Math.max(c.pageStart, c.pageEnd ?? c.pageStart)]);
                }
                for (const [key, ids] of idsByName) if (ids.size > 1) { delete citationPages[key]; delete chunkPages[key]; }
                ragInfo = { status: "hit", count: chunks.length, sources };
              } else if (typeof ragData?.note === "string" && /non disponibile|pipeline|indicizz/i.test(ragData.note)) {
                // 200 ma con nota: la pipeline RAG non è pronta (es. documenti non indicizzati).
                ragInfo = { status: "unavailable", count: 0 };
              } else {
                ragInfo = { status: "empty", count: 0 };
              }
            } else {
              ragInfo = { status: "unavailable", count: 0 };
            }
          } catch (e) {
            // RAG non disponibile (es. documenti non ancora embeddati): fallback al contesto pieno.
            console.warn("rag-search non disponibile:", e);
            ragInfo = { status: "unavailable", count: 0 };
          }
          if (live()) setProgress("Analisi in corso...");
        }

        // Aggiunto PRIMA del contesto del paziente: unshift lo porta dopo, quindi i documenti del paziente restano in cima.
        if (wikiContextText) {
          contents.unshift({ role: "user" as const, parts: [{ text: wikiContextText }] });
        }

        if (ragContextText) {
          contents.unshift({
            role: "user" as const,
            parts: [
              {
                text: `[CONTESTO RILEVANTE DAI DOCUMENTI DEL PAZIENTE]:\n${ragContextText}\n\nUsa prioritariamente queste informazioni per rispondere; se la risposta richiede dati non presenti, dichiaralo.`,
              },
            ],
          });
        }

        // Contesto documenti — OTTIMIZZAZIONE COSTI:
        // - Sintesi + DATI ESTRATTI (parametri validati): sempre inviati, sono compatti.
        // - Testo INTEGRALE dei documenti: SOLO se RAG non ha prodotto chunk (fallback).
        //   Quando RAG funziona, i passaggi rilevanti sono già nel contesto prioritario,
        //   quindi ri-mandare 4000 char per documento ad ogni turno è spreco di token/egress.
        //   Il RAG stesso viene indicizzato SOLO alla validazione del documento
        //   (App.tsx handleToggleValidation), su un testo che fonde il testo grezzo con
        //   i parametri corretti dal fisioterapista — quindi non è "testo grezzo non rivisto"
        //   ma coerente coi dati sopra, non un residuo dell'estrazione automatica.
        if (documentsData.length > 0) {
          // Documenti caricati A CONVERSAZIONE IN CORSO: fileId presenti ora ma non nei turni
          // precedenti (seenDocIdsRef). Solo se c'è già stato almeno uno scambio (messages > 0):
          // al primo messaggio tutti i documenti sono "iniziali", non aggiunte in corso.
          const conversationStarted = history.length > 0;
          const newDocIds = new Set(
            conversationStarted
              ? documentsData.map((d) => d.fileId).filter((id) => !seenDocIdsRef.current.has(id))
              : [],
          );
          // Ordina i documenti cronologicamente per data clinica (documentDate) prima di
          // iniettarli: così il modello riceve i referti in sequenza temporale corretta
          // (contrasto alla "cecità temporale"). I documenti senza data finiscono in coda.
          const sortedDocs = [...documentsData].sort(
            (a, b) => toSortableDate(a.documentDate).localeCompare(toSortableDate(b.documentDate)),
          );
          const extracted = JSON.stringify(
            sortedDocs.map((d) => ({
              fileName: d.fileName,
              documentDate: d.documentDate ?? null,
              esito: d.esito ?? null,
              // true SOLO per i documenti aggiunti dopo l'inizio di questa conversazione.
              // Omesso (undefined → assente dal JSON) per i documenti del set iniziale.
              aggiuntoInConversazione: newDocIds.has(d.fileId) ? true : undefined,
              tipo: d.docType ? `${d.docType.tipo}/${d.docType.sottotipo}` : undefined,
              summary: d.summary,
              data: itemsForModel(d.data),
            })),
            null,
            2,
          );
          // Aggiorna il set dei documenti "visti" per i turni successivi.
          for (const d of documentsData) seenDocIdsRef.current.add(d.fileId);
          const newDocsNote = newDocIds.size
            ? ` ATTENZIONE: i documenti con "aggiuntoInConversazione": true sono stati caricati ` +
              `ORA, durante la conversazione: trattali come informazione nuova che può correggere i turni precedenti.`
            : "";
          const parts: Array<{ text: string }> = [
            {
              text:
                `[SINTESI E DATI CLINICI ESTRATTI] (documenti in ORDINE CRONOLOGICO per data referto, ` +
                `dal più vecchio al più recente; documentDate = data clinica, null se non rilevata; ` +
                `esito = stato finale dell'evento se documentato, null altrimenti):${newDocsNote}\n${extracted}`,
            },
          ];
          if (!ragContextText) {
            const docTexts = sortedDocs
              .map((d) => {
                const dataDoc = d.documentDate ? ` (data: ${d.documentDate})` : "";
                const esitoDoc = d.esito ? ` (esito: ${d.esito})` : "";
                const nuovo = newDocIds.has(d.fileId) ? " [AGGIUNTO ORA IN CONVERSAZIONE]" : "";
                const tipo = d.docType ? ` [${d.docType.tipo}/${d.docType.sottotipo}]` : "";
                return `[DOCUMENTO: ${d.fileName}]${tipo}${dataDoc}${esitoDoc}${nuovo}\n${d.extractedText?.slice(0, 4000) || "(Contenuto non disponibile)"}`;
              })
              .join("\n\n---\n\n");
            parts.unshift({ text: docTexts });
          }
          contents.unshift({ role: "user" as const, parts });
        }

        // Scheda clinica del paziente (cartella compilata dal fisioterapista): sempre nel contesto se compilata, anche senza documenti.
        const recordText = identityRef.current?.clinicalRecord;
        if (recordText) contents.unshift({ role: "user" as const, parts: [{ text: recordText }] });

        // Documenti che il fisioterapista ha scelto di NON usare (illeggibili): il modello ne conosce l'esistenza e la nota, non il contenuto.
        const notes = exclusionNotes(allDocumentsData);
        if (notes.length > 0) {
          contents.unshift({
            role: "user" as const,
            parts: [
              {
                text:
                  `[DOCUMENTI NON LETTI, ESCLUSI DAL FISIOTERAPISTA]: i documenti seguenti NON sono stati letti e il loro contenuto non è disponibile. ` +
                  `Annotazioni del fisioterapista (non verificate sul documento):\n` +
                  notes.map((n) => `- ${n.fileName}: ${n.note}`).join("\n"),
              },
            ],
          });
        }

        // Wiki: il modello vede solo i TITOLI degli articoli (nel system prompt). Il contenuto
        // NON è nel contesto: rag-search cerca solo nei documenti del paziente, la wiki non è
        // indicizzata. Il vecchio ripiego (primi 6 articoli in ordine alfabetico quando il RAG
        // era vuoto) iniettava estratti non pertinenti ed è stato rimosso (issue #7).

        // Contesto TEMPORALE ATTUALE — consapevolezza di data/ora corrente (contrasta la
        // "cecità temporale": il modello sa "che giorno è oggi" e può calcolare da quanto
        // tempo è avvenuto un evento). Rigenerato ad ogni messaggio con new Date(). Messo
        // per ultimo così finisce in testa a `contents`, ben visibile al modello.
        contents.unshift({
          role: "user" as const,
          parts: [
            {
              text: `[CONTESTO TEMPORALE ATTUALE]:\nOggi è ${formatItalianDateTime(new Date())} (fuso Europe/Rome). Usa questo istante come "adesso" per ogni ragionamento temporale.`,
            },
          ],
        });

        // Singola chiamata ad ai-proxy con un dato system prompt. Il resto della
        // L'edge function ai-proxy legge tutto da `config` (systemInstruction,
        // generationConfig fields e tools come SIBLING). Vedi supabase/functions/ai-proxy.
        const callAi = async (systemPrompt: string): Promise<AiCallResult> => {
          const config: any = {
            systemInstruction: { parts: [{ text: systemPrompt }] },
            // Allineato a didi_allcloud_cloudflare (chat reasoning): deterministico.
            temperature: 0.1,
            maxOutputTokens: 16384,
            // Thinking (reasoning) attivo per la chat: flash-lite lo ha OFF di default, lo attiviamo
            // con budget "low" (economico) via il campo unificato OpenRouter inoltrato dal gateway.
            // Migliora l'interpretazione di domande ambigue/colloquiali e il ragionamento clinico.
            reasoning: { effort: "low" },
          };
          // Grounding Google Search (opzionale, attivabile dall'utente).
          if (webSearch) {
            config.tools = [{ googleSearch: {} }];
          }

          const requestBody: any = nameMask ? nameMask.maskContents({ model, contents, config }) : { model, contents, config };

          const resp = await fetch(
            `${SUPABASE_URL}/functions/v1/ai-proxy`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify(requestBody),
            },
          );

          if (!resp.ok) {
            let errText = "";
            let retryable = false;
            try {
              errText = await resp.text();
              // Se la risposta contiene retryable:true, mostriamo il pulsante "Riprova".
              const errJson = JSON.parse(errText);
              retryable = !!errJson?.retryable;
            } catch {
              // Non-JSON: usiamo il testo grezzo.
            }
            console.warn("AI proxy error:", errText.slice(0, 200));
            return { ok: false, retryable };
          }

          const data = await resp.json();
          // Concatena TUTTI i part testuali: Gemini a volte spezza la risposta
          // in più part (specie col reasoning attivo) e leggere solo parts[0]
          // troncava l'output a metà. I part di thinking (thought: true) vanno
          // esclusi: sono ragionamento interno, non risposta.
          const respParts: Array<{ text?: string; thought?: boolean }> =
            data.candidates?.[0]?.content?.parts || [];
          const modelText: string = respParts
            .filter((p) => !p.thought)
            .map((p) => p.text || "")
            .join("");
          const rawText = nameMask ? nameMask.unmask(modelText) : modelText; // il fisioterapista non vede mai il segnaposto
          const finishReason: string = data.candidates?.[0]?.finishReason || "";
          if (finishReason && finishReason !== "STOP") {
            // Diagnostica troncamenti lato modello (es. MAX_TOKENS, SAFETY).
            console.warn("AI finishReason:", finishReason);
          }
          // Risposta vuota (HTTP 200 ma nessun testo): capita quando il modello
          // viene filtrato, esaurisce il budget nel thinking o tronca. NON è una
          // risposta valida — trattarla come tale produrrebbe una bolla vuota.
          // È un errore ritentabile.
          if (!rawText.trim()) {
            console.warn("AI risposta vuota (finishReason:", finishReason || "n/d", ")");
            return { ok: false, retryable: true };
          }
          // Format e citation pre-processing
          const formatted = preprocessCitations(rawText, {
            files: files.filter((f) => !notEligibleIds.has(f.id)), // un documento escluso/non validato non si cita
            documentsData,
            libraryItems,
            citationPages,
            chunkPages,
          });
          return {
            ok: true,
            text: formatMD(formatted),
            sources: data.candidates?.[0]?.groundingMetadata
              ?.groundingChunks?.map((ch: any) => ({
                title: ch.web?.title || ch.retrievedContext?.title || "",
                uri: ch.web?.uri || "",
              })) || [],
          };
        };

        const errorMessage = (retryable: boolean): Message => ({
          role: "model",
          text: retryable
            ? "⏳ L'AI non è momentaneamente disponibile. Clicca **Riprova** per riprovare."
            : "Mi dispiace, si è verificato un errore nella comunicazione con l'AI. Riprova tra poco.",
          retryable,
        });

        // Il modello vede solo il segnaposto: gli si dice che è il nome del paziente, altrimenti risponde «non c'è un nome proprio».
        const maskNote = nameMask
          ? `\n\n[RISERVATEZZA] Nei documenti e nella conversazione il nome del paziente è sostituito dal segnaposto ${nameMask.tag}. Trattalo come il nome proprio del paziente: usalo tale e quale quando ti riferisci a lui. Non dire mai che il nome «non è presente», «anonimo» o «indicato solo come segnaposto», e non tentare di ricostruire il nome vero.`
          : "";
        // Il modello deve sapere se ha il web. Attivo: decide da solo se cercare, gli si chiede di farlo per i dati aggiornati e di preferire fonti autorevoli. Spento: non deve far passare la memoria per aggiornamenti verificati
        // (un'istruzione, non un filtro: l'API non permette di limitare le fonti).
        const webNote = webSearch
          ? `\n\n[RICERCA WEB ATTIVA] Per linee guida, evidenze o dati aggiornati cerca sul web e cita le fonti, preferendo PubMed, linee guida di società scientifiche e fonti istituzionali. Non citare mai anni successivi a quello odierno.`
          : `\n\n[RICERCA WEB NON ATTIVA] Non hai accesso al web: non dichiarare di aver consultato linee guida, studi o aggiornamenti recenti e non citare PMID, DOI, anni di pubblicazione o fonti che non siano nei documenti del paziente. Se rispondi con le tue conoscenze generali, dillo e precisa che non sono verificate; per evidenze aggiornate suggerisci di attivare la ricerca web. Non citare mai anni successivi a quello odierno.`;
        const result = await callAi(buildSystemPrompt(promptCtx) + maskNote + webNote);

        if (!live()) {
          // La conversazione è cambiata mentre la richiesta era in corso: la risposta NON entra nella chat corrente.
          // Se è riuscita e conosciamo la sessione di origine, la si consegna a chi la salva lì (altrimenti si perde).
          if (result.ok && origin?.id && sessionOptsRef.current?.onOrphanReply) {
            sessionOptsRef.current.onOrphanReply(
              { id: origin.id, epoch: origin.epoch },
              { role: "model", text: result.text || "", ragInfo, sources: result.sources, replyId: crypto.randomUUID() },
            );
          } else {
            console.warn("Risposta AI scartata: la conversazione è cambiata mentre era in corso.");
          }
          return;
        }
        setThinking(false);
        setProgress("");

        if (!result.ok) {
          setMessages((prev) => [...prev, errorMessage(!!result.retryable)]);
        } else {
          setMessages((prev) => [
            ...prev,
            { role: "model", text: result.text || "", ragInfo, sources: result.sources },
          ]);
        }
      } catch (e) {
        console.warn("Chat error:", e);
        if (!live()) return;
        setThinking(false);
        setProgress("");
        setMessages((prev) => [
          ...prev,
          {
            role: "model",
            text: "Errore di connessione. Verifica la tua connessione e riprova.",
          },
        ]);
      } finally {
        if (live()) setIsProcessing(false);
      }
    },
    [
      isProcessing,
      messages,
      documentsData,
      allDocumentsData,
      notEligibleIds,
      libraryItems,
      files,
      model,
      webSearch,
      patientId,
    ],
  );

  // Nota di sistema per i documenti caricati a conversazione in corso.
  //
  // Serve a due cose insieme. Per l'utente: una riga nella chat che dice cosa è stato
  // aggiunto e quando, senza dover tornare in validazione. Per il modello: il testo
  // entra in `contents` come turno utente, così una domanda successiva del tipo "cosa
  // ne pensi del referto?" ha un antecedente esplicito nella conversazione. Il flag
  // `aggiuntoInConversazione` nel JSON dei documenti resta: dice QUALI sono nuovi,
  // questa nota dice QUANDO sono arrivati e in che punto del discorso.
  const addDocumentsNote = useCallback((fileNames: string[]) => {
    const names = fileNames.filter(Boolean);
    if (names.length === 0) return;
    const at = new Date();
    const quando = formatItalianDateTime(at);
    const elenco = names.join(", ");
    const text =
      names.length === 1
        ? `[SISTEMA] L'utente ha caricato un nuovo documento durante la conversazione, il ${quando}: ${elenco}. ` +
          `Se nei messaggi seguenti parla di "il documento", "il referto appena caricato" o simili senza specificare, si riferisce a questo. ` +
          `Trattalo come informazione nuova, che può correggere quanto detto nei turni precedenti.`
        : `[SISTEMA] L'utente ha caricato ${names.length} nuovi documenti durante la conversazione, il ${quando}: ${elenco}. ` +
          `Se nei messaggi seguenti parla dei documenti appena caricati senza specificare quale, si riferisce a questi. ` +
          `Trattali come informazione nuova, che può correggere quanto detto nei turni precedenti.`;
    setMessages((prev) => [
      ...prev,
      { role: "user", text, kind: "system-note", noteFiles: names, noteAt: at.toISOString() },
    ]);
  }, []);

  // Aggiunge messaggi alla chat corrente SENZA cambiare il contesto (non scarta richieste in volo).
  const appendMessages = useCallback((extra: Message[]) => setMessages((prev) => [...prev, ...extra]), []);

  /** Dichiara i documenti che fanno parte della conversazione ripristinata/importata/avviata: non sono «aggiunti in corso». */
  const seedSeenDocs = useCallback((fileIds: string[]) => {
    for (const id of fileIds) seenDocIdsRef.current.add(id);
  }, []);

  const clearMessages = useCallback(() => {
    resetContext();
    setMessages([]);
    // Nuova conversazione: azzera i documenti "visti", così il set corrente torna a essere
    // quello iniziale (nessuna aggiunta in corso finché non se ne caricano di nuovi).
    seenDocIdsRef.current = new Set();
  }, [resetContext]);

  // Rigenera l'ultima risposta del modello. La cronologia da dare al modello si costruisce QUI, esplicitamente: tutto tranne la
  // risposta da sostituire e la domanda a cui rispondeva. Una nota di sistema in coda (documento caricato dopo la risposta) resta
  // dov'è nel discorso e non impedisce di scartare la vecchia risposta.
  const regenerateLast = useCallback(async () => {
    if (isProcessing) return;
    // Le note di sistema hanno role "user" ma non sono domande: rigenerare deve ripescare l'ultima domanda VERA.
    const isQuestion = (m: Message) => m.role === "user" && m.kind !== "system-note";
    const qIdx = messages.map(isQuestion).lastIndexOf(true);
    if (qIdx < 0) return;
    const question = messages[qIdx];
    // La risposta da scartare è l'ultima del modello DOPO quella domanda (se la richiesta era fallita non c'è).
    let aIdx = -1;
    for (let i = messages.length - 1; i > qIdx; i--) {
      if (messages[i].role === "model") {
        aIdx = i;
        break;
      }
    }
    const base = messages.filter((_, i) => i !== qIdx && i !== aIdx);
    setMessages(base);
    await sendMessage(question.text, base);
  }, [isProcessing, messages, sendMessage]);

  return useStable({
    messages,
    setMessages: replaceMessages,
    seedSeenDocs,
    appendMessages,
    isProcessing,
    thinking,
    progress,
    sendMessage,
    clearMessages,
    addDocumentsNote,
    regenerateLast,
    webSearch,
    setWebSearch,
  });
}
