-- 20260625000006_create_rag_system.sql
-- RAG: pgvector extension + document_chunks (chunked + embedded) + match_chunks_hybrid RPC.
-- Stack: bge-m3 (1024 dim) via HF Inference API + BM25 tsvector italiano.
-- Hybrid search con Reciprocal Rank Fusion (RRF) — standard 2026.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.document_chunks (
  id BIGSERIAL PRIMARY KEY,

  -- Riferimenti
  document_id text NOT NULL,
  patient_id text NOT NULL,
  user_id uuid NOT NULL,

  -- Posizione nel documento (per citazioni precise)
  chunk_index integer NOT NULL,
  page_start integer,
  page_end integer,
  char_start integer,
  char_end integer,

  -- Contextual Retrieval: chunk + contesto LLM-generated
  content text NOT NULL,
  context_prefix text NOT NULL,
  content_with_context text NOT NULL,
  embedding vector(1024),  -- bge-m3 dim

  -- Metadata
  document_name text NOT NULL,
  document_type text,

  created_at timestamptz DEFAULT CLOCK_TIMESTAMP(),

  UNIQUE(document_id, chunk_index)
);

COMMENT ON TABLE public.document_chunks IS 'Chunk indicizzati per RAG: content (raw), context_prefix (LLM-generated), embedding (bge-m3 1024-dim), content_tsv (BM25 italiano).';
COMMENT ON COLUMN public.document_chunks.context_prefix IS 'Contextual Retrieval: breve sommario del contesto (doc, pagine, sezione) prepend al chunk prima dell''embedding. Riduce ~35% i retrieval failures.';
COMMENT ON COLUMN public.document_chunks.content_with_context IS 'Il chunk con context_prefix prepeso. È quello che viene effettivamente embedded.';

-- BM25 tsvector italiano. Aggiunto DOPO i COMMENT delle altre colonne perché
-- content_tsv non fa parte della CREATE TABLE iniziale (è una colonna GENERATED,
-- va creata con ALTER TABLE ADD COLUMN prima di poterci fare COMMENT).
ALTER TABLE public.document_chunks
  ADD COLUMN IF NOT EXISTS content_tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('italian', content)) STORED;

COMMENT ON COLUMN public.document_chunks.content_tsv IS 'Tsvector generato automaticamente da content (italiano) per BM25 search.';

-- Indice ANN per vector search (ivfflat lists=100 è buon default per < 1M righe)
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding
  ON public.document_chunks
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

-- Indice GIN per BM25 full-text
CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv
  ON public.document_chunks
  USING GIN (content_tsv);

-- Indici secondari per filtri (RLS li applica ai risultati)
CREATE INDEX IF NOT EXISTS idx_document_chunks_user ON public.document_chunks (user_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_patient ON public.document_chunks (patient_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_document ON public.document_chunks (document_id);

ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "manage own chunks" ON public.document_chunks;
CREATE POLICY "manage own chunks" ON public.document_chunks FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- RPC ibrida: dense (cosine vector) + sparse (BM25 tsvector) con RRF.
-- Standard 2026 per RAG in produzione.
CREATE OR REPLACE FUNCTION public.match_chunks_hybrid (
  query_embedding vector(1024),
  query_text text,
  match_patient_id text,
  match_count int DEFAULT 30,
  rrf_k int DEFAULT 60
)
RETURNS TABLE (
  id bigint,
  document_id text,
  document_name text,
  chunk_index int,
  page_start int,
  page_end int,
  content text,
  context_prefix text,
  rrf_score float
)
LANGUAGE sql STABLE
AS $$
WITH dense AS (
  SELECT
    c.id,
    ROW_NUMBER() OVER (ORDER BY c.embedding <=> query_embedding) AS rank
  FROM public.document_chunks c
  WHERE c.patient_id = match_patient_id
  ORDER BY c.embedding <=> query_embedding
  LIMIT match_count
),
sparse AS (
  SELECT
    c.id,
    ROW_NUMBER() OVER (
      ORDER BY ts_rank_cd(c.content_tsv, plainto_tsquery('italian', query_text)) DESC
    ) AS rank
  FROM public.document_chunks c
  WHERE c.patient_id = match_patient_id
    AND c.content_tsv @@ plainto_tsquery('italian', query_text)
  ORDER BY ts_rank_cd(c.content_tsv, plainto_tsquery('italian', query_text)) DESC
  LIMIT match_count
),
combined AS (
  SELECT
    COALESCE(d.id, s.id) AS id,
    COALESCE(d.rank, s.rank + match_count) AS d_rank,
    COALESCE(s.rank, d.rank + match_count) AS s_rank,
    (COALESCE(1.0 / (rrf_k + d.rank), 0.0) + COALESCE(1.0 / (rrf_k + s.rank), 0.0)) AS rrf
  FROM dense d
  FULL OUTER JOIN sparse s ON d.id = s.id
)
SELECT
  c.id,
  c.document_id,
  c.document_name,
  c.chunk_index,
  c.page_start,
  c.page_end,
  c.content,
  c.context_prefix,
  comb.rrf AS rrf_score
FROM combined comb
JOIN public.document_chunks c ON c.id = comb.id
ORDER BY comb.rrf DESC
LIMIT match_count;
$$;

COMMENT ON FUNCTION public.match_chunks_hybrid IS
  'Hybrid search (dense cosine + sparse BM25) con Reciprocal Rank Fusion. match_count default 30.';
