// Hook: wiki graph e knowledge base.
// Carica i dati wiki per la visualizzazione a grafo e la ricerca.

import { useStable } from "./useStable";
import { useState, useCallback, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/external";
import type { LibraryItem } from "@/types";

// Ruoli wiki visibili: la wiki medica e quella condivisa.
const VISIBLE_ROLES = ["both", "fisioterapista"];

export interface WikiGraphNode {
  id: string;
  name: string;
  group: string;
  val: number;
}

export interface WikiGraphLink {
  source: string;
  target: string;
  value: number;
}

export interface WikiGraphData {
  nodes: WikiGraphNode[];
  links: WikiGraphLink[];
}

// La wiki è una KB statica condivisa, filtrata per role (fisioterapista|both),
// NON per utente: la tabella wiki_articles non ha user_id (vedi migration 7).
export function useWiki(role: "fisioterapista" | null) {
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [showWikiGraph, setShowWikiGraph] = useState(false);
  const [showKnowledgeMap, setShowKnowledgeMap] = useState(false);
  const [wikiGraphData, setWikiGraphData] = useState<WikiGraphData>({ nodes: [], links: [] });
  const [isWikiGraphLoading, setIsWikiGraphLoading] = useState(false);
  const [wikiSearchQuery, setWikiSearchQuery] = useState("");
  const [showLibrary, setShowLibrary] = useState(false);
  const [activeLibraryItem, setActiveLibraryItem] = useState<LibraryItem | null>(null);
  // Testo degli articoli già scaricato (per id): la lista carica solo i metadati; il contenuto si legge all'apertura di un
  // articolo e resta in memoria per la sessione di lavoro (T3.3). Si svuota al cambio di ruolo.
  const contentCacheRef = useRef(new Map<string, string>());
  const inFlightRef = useRef(new Map<string, Promise<string | null>>());
  // Il grafo si costruisce una volta per ruolo (T3.4): scarica tutti i testi per ricavare i link.
  const graphBuiltRef = useRef(false);
  // "Epoca" dei dati: cresce al cambio di ruolo e a ogni scrittura riuscita. Le letture partite in un'epoca precedente non
  // possono più scrivere nella cache né pubblicare il grafo (risposte tardive di un ruolo/testo superato).
  const epochRef = useRef(0);
  const buildIdRef = useRef(0);
  const buildingGraphRef = useRef<number | null>(null);

  // Carica wiki items visibili al role corrente (vedi visibleRoles).
  const loadLibraryItems = useCallback(async () => {
    if (!role) return;
    const { data, error } = await supabase
      .from("wiki_articles")
      .select("id, title, category, source_path") // niente `content`: ~750 KB di markdown scaricati a ogni caricamento
      .in("role", VISIBLE_ROLES)
      .order("title");
    if (!error && data) {
      setLibraryItems(
        data.map(
          (item): LibraryItem => ({
            id: item.id,
            title: item.title,
            content: contentCacheRef.current.get(item.id), // già scaricato in precedenza (o undefined)
            category: item.category ?? "",
            sourcePath: item.source_path ?? undefined,
          }),
        ),
      );
    }
  }, [role]);

  // Contenuto di UN articolo: dalla cache, altrimenti una richiesta (deduplicata se già in corso). `null` = errore di lettura.
  const getLibraryContent = useCallback(async (id: string): Promise<string | null> => {
    const cached = contentCacheRef.current.get(id);
    if (cached !== undefined) return cached;
    const running = inFlightRef.current.get(id);
    if (running) return running;
    const epoch = epochRef.current;
    const request = (async () => {
      const { data, error } = await supabase.from("wiki_articles").select("content").eq("id", id).maybeSingle();
      if (error || !data) return null;
      const content = (data as { content: string | null }).content ?? "";
      if (epoch === epochRef.current) contentCacheRef.current.set(id, content); // letta in un'epoca superata: si restituisce ma non si memorizza
      return content;
    })().finally(() => {
      if (inFlightRef.current.get(id) === request) inFlightRef.current.delete(id);
    });
    inFlightRef.current.set(id, request);
    return request;
  }, []);

  // Al cambio di ruolo gli articoli visibili cambiano: la cache dei testi riparte da zero.
  useEffect(() => {
    epochRef.current++;
    contentCacheRef.current = new Map();
    inFlightRef.current = new Map();
    graphBuiltRef.current = false;
    setWikiGraphData({ nodes: [], links: [] });
  }, [role]);

  // Carica la libreria al mount e ad ogni cambio di ruolo.
  useEffect(() => {
    loadLibraryItems();
  }, [loadLibraryItems]);

  // Costruisci grafo wiki — logica IDENTICA al progetto originale
  // (didi_allcloud_cloudflare/src/lib/wiki.ts::buildWikiGraph):
  // - categoria dedotta da keyword nell'id (specialità mediche) → colori sensati;
  // - connessioni REALI tramite wikilink [[...]] e link markdown [..](file.md),
  //   NON "il contenuto include il titolo" (che generava un groviglio di falsi link).
  const buildWikiGraph = useCallback(async (force = false) => {
    if (!role || (graphBuiltRef.current && force !== true)) return;
    // Una costruzione della STESSA epoca è già in corso (anche doppia apertura in dev/StrictMode): ~750 KB. Una partita prima
    // di una modifica/cambio ruolo è superata e non blocca quella nuova.
    if (buildingGraphRef.current === epochRef.current) return;
    const epoch = epochRef.current;
    const myBuild = ++buildIdRef.current;
    buildingGraphRef.current = epoch;
    const stopLoading = () => {
      if (buildingGraphRef.current === epoch) buildingGraphRef.current = null;
      if (myBuild === buildIdRef.current) setIsWikiGraphLoading(false); // solo l'ultima costruzione spegne lo spinner
    };
    setIsWikiGraphLoading(true);
    const { data, error } = await supabase
      .from("wiki_articles")
      .select("id, title, content, category")
      .in("role", VISIBLE_ROLES);
    if (epoch !== epochRef.current) {
      stopLoading(); // ruolo cambiato o articolo modificato mentre si scaricava: risposta superata
      return;
    }
    if (error || !data) {
      stopLoading();
      return;
    }

    const nodeIds = new Set(data.map((i) => i.id));
    // Il grafo ha già scaricato tutti i testi: servono anche per aprire gli articoli senza altre richieste.
    for (const i of data) contentCacheRef.current.set(i.id, i.content ?? "");

    const getCategory = (id: string): string => {
      const name = id.toLowerCase();
      if (name.includes("index")) return "indice";
      if (name.includes("cancer") || name.includes("carcinoma") || name.includes("leukemia") || name.includes("lymphoma") || name.includes("malignancy")) return "oncologia";
      if (name.includes("cardio") || name.includes("aortic") || name.includes("heart") || name.includes("fibrillation") || name.includes("vascular")) return "cardiologia";
      if (name.includes("infection") || name.includes("bacterial") || name.includes("covid") || name.includes("hiv") || name.includes("sepsis") || name.includes("hepatitis")) return "infettivologia";
      if (name.includes("kidney") || name.includes("renal") || name.includes("nephro")) return "nefrologia";
      if (name.includes("lung") || name.includes("asthma") || name.includes("copd") || name.includes("pneumonia") || name.includes("pulmonary")) return "pneumologia";
      if (name.includes("diabetes") || name.includes("thyroid") || name.includes("adrenal") || name.includes("hypo") || name.includes("hyper")) return "endocrinologia";
      if (name.includes("cognitive") || name.includes("bias") || name.includes("diagnostic")) return "metodologia";
      return "generale";
    };

    const nodes: WikiGraphNode[] = data.map((item) => ({
      id: item.id,
      name: item.title,
      group: getCategory(item.id),
      val: 3,
    }));

    const links: WikiGraphLink[] = [];
    const wikiLinkRegex = /\[\[(.*?)\]\]/g;
    const mdLinkRegex = /\[.*?\]\((.*?)\.md\)/g;

    const pushLink = (sourceId: string, targetRaw: string) => {
      const cleanTarget = targetRaw.toLowerCase().replace(/\s+/g, "-");
      const targetId = `wiki-${cleanTarget}`;
      if (
        nodeIds.has(targetId) &&
        targetId !== sourceId &&
        !links.some((l) => l.source === sourceId && l.target === targetId)
      ) {
        links.push({ source: sourceId, target: targetId, value: 1 });
      }
    };

    for (const item of data) {
      const content = item.content || "";
      let m: RegExpExecArray | null;
      wikiLinkRegex.lastIndex = 0;
      while ((m = wikiLinkRegex.exec(content)) !== null) pushLink(item.id, m[1]);
      mdLinkRegex.lastIndex = 0;
      while ((m = mdLinkRegex.exec(content)) !== null) pushLink(item.id, m[1]);
    }

    setWikiGraphData({ nodes, links });
    graphBuiltRef.current = true;
    stopLoading();
  }, [role]);

  return useStable({
    libraryItems,
    setLibraryItems,
    loadLibraryItems,
    getLibraryContent,
    showWikiGraph,
    setShowWikiGraph,
    showKnowledgeMap,
    setShowKnowledgeMap,
    wikiGraphData,
    setWikiGraphData,
    isWikiGraphLoading,
    wikiSearchQuery,
    setWikiSearchQuery,
    buildWikiGraph,
    showLibrary,
    setShowLibrary,
    activeLibraryItem,
    setActiveLibraryItem,
  });
}
