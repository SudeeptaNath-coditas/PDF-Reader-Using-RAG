# RAG PDF Reader — Phase 2: Conversational Memory

## Goal

Move from stateless Q&A (every question is independent) to a real multi-turn chat where the system remembers what was discussed earlier in the conversation.

---

## Strategy overview

Every conversation gets a **`chat_id`**. After each exchange, the backend asks the LLM to produce a **rolling summary** of everything discussed so far. That summary (and optionally the last 2–4 raw message pairs) is injected into the next LLM prompt. Only the **latest summary** is kept in the DB — no history of summaries — to save space. Full message rows are kept for UI restore and safety.

```
User message
   │
   ▼
Load chat (summary + document_id)
   │
   ▼
Rewrite standalone retrieval query (summary + question)
   │
   ▼
Embed → pgvector search (same as Phase 1)
   │
   ▼
LLM prompt = system(PDF chunks) + conversation summary + recent turns + user message
   │
   ▼
Stream answer to client
   │
   ▼
Persist user + assistant messages
   │
   ▼
Summarizer LLM call: old_summary + new exchange → new_summary
   │
   ▼
UPDATE chats.summary  (overwrite; old summary discarded)
```

---

## Phase 2 milestones

---

### 2.1 — Schema + `chat_id` lifecycle ✅ (current)

**Goal:** Give every conversation a stable ID and wire it through the DB, API, and UI.

**What changes:**

| Layer | Change |
|-------|--------|
| **DB** | Add `chats` table (id, document_id, summary, timestamps). Add `messages` table (id, chat_id, role, content, created_at). |
| **Backend** | `POST /chats` — create a new chat for a document. Validate `chat_id` on `POST /chat/stream`. |
| **Frontend** | Call `POST /chats` on chat screen open; store `chat_id` in state; send with every message. |

**LLM prompt:** unchanged from Phase 1 (summary is empty; no history injected yet).

**Done when:** First message creates a `chat_id`; follow-ups use the same ID; `chats` row exists in DB tied to `document_id`.

---

### 2.2 — Persist messages

**Goal:** Save every user/assistant turn to the DB so the UI can be restored on refresh.

**What changes:**

| Layer | Change |
|-------|--------|
| **Backend** | After streaming completes, `INSERT` user message + assistant message into `messages`. |
| **Backend** | `GET /chats/:id/messages` — return full message list. |
| **Frontend** | On `ChatScreen` mount with existing `chat_id`, fetch and render prior messages. |

**LLM prompt:** still unchanged.

**Done when:** Page refresh restores the full chat history from DB.

---

### 2.3 — Summary in LLM prompt

**Goal:** Inject the conversation summary so the LLM understands prior context when answering.

**What changes:**

| Layer | Change |
|-------|--------|
| **Backend** | Load `chats.summary` before calling LLM. Pass it to `streamAnswer`. |
| **`llm.js`** | Accept `summary` param; add it as a second system block: `"Conversation so far:\n{summary}"`. |

**LLM prompt shape:**
```
[system] You are a helpful assistant. Answer using ONLY the context below…
         PDF Context: …chunks…
[system] Conversation so far: {summary}   ← new
[user]   {question}
```

**Done when:** Follow-up questions like "What about Q2?" are answered correctly because the LLM knows what Q1 was about.

---

### 2.4 — Post-turn summarization

**Goal:** After each exchange, produce and store an updated rolling summary (overwrite only).

**What changes:**

| Layer | Change |
|-------|--------|
| **New `summarizer.js` service** | Non-streaming LLM call. Input: `old_summary + user_message + assistant_message`. Output: condensed running summary (max ~600 tokens). |
| **`/chat/stream` route** | After stream ends, call summarizer, then `UPDATE chats.summary`. |
| **DB** | No new table — just overwrite `chats.summary`. Old summary is discarded. |

**Summarizer prompt intent:**
> "Produce a concise running summary of this conversation. Preserve: topics, entities, numbers, unresolved questions. Drop redundant phrasing. Max 600 tokens."

**Done when:** `chats.summary` is updated after every turn; LLM (phase 2.3+) uses the new version on the next question.

---

### 2.5 — Contextual retrieval (query rewriting)

**Goal:** Fix the case where follow-up questions like "Tell me more about that" produce bad chunk retrieval because they are too vague to embed accurately on their own.

**What changes:**

| Layer | Change |
|-------|--------|
| **New `queryRewriter.js` service** | Non-streaming LLM call. Input: `summary + question`. Output: standalone self-contained query. |
| **`/chat/stream` route** | Rewrite the question before embedding it for pgvector search. |

**Example:**
- User asks: "What about the second point?"
- Rewriter uses summary context → standalone query: "What does the document say about the second revenue driver mentioned?"
- That query is embedded and used for pgvector search.

**Done when:** Retrieval accuracy improves on follow-up and pronoun-heavy questions.

---

### 2.6 — Hybrid context (optional refinement)

**Goal:** Supplement the summary with the last 2–4 raw message pairs for high-fidelity short-term accuracy (exact quotes, numbers, phrasing).

**What changes:**

| Layer | Change |
|-------|--------|
| **Backend** | `SELECT` last N messages from `messages` for this `chat_id`. |
| **`llm.js`** | Pass recent pairs as actual `{ role, content }` messages in the OpenAI call. |

**LLM prompt shape:**
```
[system] PDF context + summary
[user]   message N-2
[assistant] response N-2
[user]   message N-1
[assistant] response N-1
[user]   current question
```

**Done when:** "You just mentioned X, can you elaborate?" works even when X is not well captured in the summary.

---

## DB schema additions (Phases 2.1+)

```sql
CREATE TABLE chats (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id  UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  summary      TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id    UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX messages_chat_id_idx ON messages (chat_id, created_at);
```

---

## API surface (Phases 2.1+)

| Endpoint | Phase | Purpose |
|----------|-------|---------|
| `POST /chats` | 2.1 | `{ document_id }` → `{ chat_id }` |
| `POST /chat/stream` | 2.1+ | `{ chat_id, document_id, question }` |
| `GET /chats/:id/messages` | 2.2 | Restore UI after refresh |
