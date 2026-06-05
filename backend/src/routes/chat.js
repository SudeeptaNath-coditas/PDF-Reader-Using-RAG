import { Router } from "express";
import pool from "../db.js";
import { embedTexts } from "../services/embedder.js";
import { streamAnswer } from "../services/llm.js";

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

  if (chunks.length === 0) {
    // stream a graceful refusal instead of an error status
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(`data: ${JSON.stringify("I don't have enough information in this document to answer that question.")}\n\n`);
    res.write("data: [DONE]\n\n");
    return res.end();
  }

  try {
    await streamAnswer(question, chunks, res);
  } catch (err) {
    console.error("LLM streaming failed:", err);
    if (!res.headersSent) res.status(502).json({ error: "LLM streaming error" });
  }
});

export default router;
