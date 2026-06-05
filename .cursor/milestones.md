# RAG PDF Reader — Phase 1 Milestones

## What you are building

A chat-style app where the user uploads a PDF. The app turns the PDF into searchable meaning fingerprints (embeddings) in Postgres. When they ask a question, the app finds the most relevant PDF pieces, sends those to an LLM, and streams the answer back on screen. **Phase 1: each question stands alone** — no chat history sent to the LLM.

---

## Tech stack (Phase 1)

| Layer | Choice |
|--------|--------|
| **Backend** | Node.js (e.g. Express or Fastify) |
| **Database** | PostgreSQL with **pgvector** extension |
| **Embeddings** | **OpenAI** — same model for upload and query |
| **LLM** | OpenAI or another provider; must support **streaming** |
| **Frontend** | Simple SPA — **React** |

---

## Big picture (library analogy)

| Piece | Layman analogy |
|--------|----------------|
| **PDF** | A book the user brings in |
| **Chunking** | Cutting the book into small paragraphs |
| **Embeddings** | A numeric fingerprint of what each paragraph *means* |
| **pgvector / Postgres** | A filing cabinet that finds paragraphs most like the question |
| **Similarity search** | Which paragraphs sound most like what the user asked? |
| **LLM** | A smart assistant that reads those paragraphs and answers in plain English |
| **Streaming** | The answer appears word-by-word, like ChatGPT typing |
| **Phase 1** | Every question is fresh — the app does not remember earlier questions in the prompt |

---

## End-to-end flow

### 1. Upload PDF
User uploads PDF → extract text → split into chunks → create OpenAI embeddings → store in Postgres (pgvector).

### 2. Ask question
User types question → embed question (OpenAI, same model) → similarity search in DB → top chunks = context → LLM with context → stream answer to React UI.

---

## Milestone 0 — Decisions and skeleton

**Goal:** Know your building blocks before writing much code.

1. **Stack (locked for Phase 1)**
   - Backend: **Node.js**
   - DB: **PostgreSQL + pgvector**
   - Embeddings: **OpenAI** (one model for ingest + query)
   - LLM: OpenAI or other; **streaming required**
   - Frontend: **React** SPA

2. **Document session model**
   - One PDF per session (or per chat tab).
   - Store: `document_id`, filename, upload time.
   - All chunks link to `document_id`.

3. **Repo layout (conceptual)**
   - `backend/` — routes (upload, ask, health), services
   - `backend/services/` — PDF parse, chunk, embed, retrieve, LLM
   - `db/` or `backend/db/` — schema, migrations
   - `frontend/` — React chat UI

**Done when:** Empty repo runs hello-world API + React dev server.

---

## Milestone 1 — Database and vectors

**Goal:** Postgres can store and search vectors.

1. Install PostgreSQL; enable **pgvector**.
2. Tables (example):
   - `documents` — id, filename, created_at
   - `chunks` — id, document_id, text, page (optional), embedding vector, chunk_index
3. Index on embeddings (HNSW or IVFFlat) for faster search.
4. Smoke test: insert one vector, run nearest-neighbor query.

**Done when:** Similarity query works in SQL or a small Node script.

---

## Milestone 2 — PDF → text → chunks (ingestion, no LLM yet)

**Goal:** Turn a PDF into storable text pieces.

1. **Upload API:** `POST /documents/upload` (multipart PDF).
2. **Extract text:** e.g. `pdf-parse`, `pdfjs-dist`, or `pdf-lib` + text layer (Phase 1 = text pages; tables/images later).
3. **Chunking:** ~500–1000 characters with overlap (~100 chars); optional paragraph-aware split.
4. Persist chunks in DB (embedding nullable until Milestone 3).

**Done when:** Upload returns `document_id` and N chunk rows with readable text.

---

## Milestone 3 — Embeddings and storage

**Goal:** Each chunk is searchable via OpenAI embeddings.

1. **Embedding service:** `embedTexts(string[]): Promise<number[][]>` using OpenAI API.
2. Batch-embed all chunks for a document after upload.
3. Update `chunks.embedding` (dimension matches model, e.g. 1536 for `text-embedding-3-small`).
4. Handle failures (retry or mark document failed).

**Done when:** Test query embedding returns relevant chunks from that PDF.

---

## Milestone 4 — Retrieval (question → relevant chunks)

**Goal:** Given a question, return best context — no LLM yet.

1. **Ask API (debug):** `POST /chat/ask` with `document_id` + `question`.
2. Embed question with **same OpenAI embedding model** as chunks.
3. **pgvector query:** filter by `document_id`, order by distance, `LIMIT k` (k = 3–8).
4. Return chunk