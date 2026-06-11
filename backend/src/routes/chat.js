import { Router } from "express";
import pool from "../db.js";
import { embedTexts } from "../services/embedder.js";
import { streamAnswer } from "../services/llm.js";
import { updateSummary } from "../services/summarizer.js";

const router = Router();
const TOP_K = 5;
const DISTANCE_THRESHOLD = 0.75; // cosine distance; 0 = identical, 2 = opposite

router.post("/ask", async (req, res) => {
  const { document_id, question } = req.body ?? {};

  if (!document_id) return res.status(400).json({ error: "document_id is required" });
  if (!question || !question.trim()) return res.status(400).json({ error: "question is required" });

  let embeddings;
  try {
    embeddings = await embedTexts([question]);
  } catch (err) {
    console.error("Embedding failed:", err);
    return res.status(502).json({ error: "Failed to embed question" });
  }

  const vector = `[${embeddings[0].join(",")}]`;

  try {
    const { rows } = await pool.query(
      `SELECT id, chunk_index, text,
              embedding <=> $1::vector AS distance
       FROM chunks
       WHERE document_id = $2
       ORDER BY distance
       LIMIT $3`,
      [vector, document_id, TOP_K]
    );

    return res.json({
      document_id,
      question,
      chunks: rows.map((r) => ({
        id: r.id,
        chunk_index: r.chunk_index,
        text: r.text,
        distance: r.distance,
      })),
    });
  } catch (err) {
    console.error("Retrieval failed:", err);
    return res.status(500).json({ error: "Database retrieval error" });
  }
});

router.post("/stream", async (req, res) => {
  const { document_id, question, chat_id } = req.body ?? {};

  if (!document_id) return res.status(400).json({ error: "document_id is required" });
  if (!question || !question.trim()) return res.status(400).json({ error: "question is required" });
  if (!chat_id) return res.status(400).json({ error: "chat_id is required" });

  // verify chat belongs to this document and load current summary
  let summary = "";
  try {
    const { rows } = await pool.query(
      "SELECT id, summary FROM chats WHERE id = $1 AND document_id = $2",
      [chat_id, document_id]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: "chat not found for this document" });
    summary = rows[0].summary ?? "";
  } catch (err) {
    console.error("Chat lookup failed:", err);
    return res.status(500).json({ error: "Database error" });
  }

  let embeddings;
  try {
    embeddings = await embedTexts([question]);
  } catch (err) {
    console.error("Embedding failed:", err);
    return res.status(502).json({ error: "Failed to embed question" });
  }

  const vector = `[${embeddings[0].join(",")}]`;

  let chunks;
  try {
    const { rows } = await pool.query(
      `SELECT text, embedding <=> $2::vector AS distance
       FROM chunks
       WHERE document_id = $1
       ORDER BY distance
       LIMIT $3`,
      [document_id, vector, TOP_K]
    );
    chunks = rows.filter((r) => r.distance < DISTANCE_THRESHOLD).map((r) => r.text);
  } catch (err) {
    console.error("Retrieval failed:", err);
    return res.status(500).json({ error: "Database retrieval error" });
  }

  const REFUSAL = "I don't have enough information in this document to answer that question.";

  if (chunks.length === 0) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(`data: ${JSON.stringify(REFUSAL)}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
    await saveMessages(pool, chat_id, question, REFUSAL);
    persistSummary(pool, chat_id, summary, question, REFUSAL).catch((err) =>
      console.error("Failed to update summary (refusal):", err)
    );
    return;
  }

  let assistantText = "";
  try {
    assistantText = await streamAnswer(question, chunks, res, summary);
  } catch (err) {
    console.error("LLM streaming failed:", err);
    if (!res.headersSent) res.status(502).json({ error: "LLM streaming error" });
    return;
  }

  // persist messages and update summary — both fire-and-forget after response is sent
  saveMessages(pool, chat_id, question, assistantText).catch((err) =>
    console.error("Failed to save messages:", err)
  );
  persistSummary(pool, chat_id, summary, question, assistantText).catch((err) =>
    console.error("Failed to update summary:", err)
  );
});

/**
 * Insert a user message and its assistant reply into the messages table.
 */
async function saveMessages(db, chatId, userContent, assistantContent) {
  await db.query(
    `INSERT INTO messages (chat_id, role, content) VALUES
       ($1, 'user',      $2),
       ($1, 'assistant', $3)`,
    [chatId, userContent, assistantContent]
  );
}

/**
 * Generate an updated rolling summary and overwrite chats.summary.
 * The old summary is discarded — only the latest is kept.
 */
async function persistSummary(db, chatId, oldSummary, userMessage, assistantMessage) {
  const newSummary = await updateSummary(oldSummary, userMessage, assistantMessage);
  await db.query(
    "UPDATE chats SET summary = $1, updated_at = NOW() WHERE id = $2",
    [newSummary, chatId]
  );
}

export default router;
