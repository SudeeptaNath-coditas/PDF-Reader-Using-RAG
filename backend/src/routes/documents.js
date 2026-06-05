import { Router } from "express";
import multer from "multer";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse").default ?? require("pdf-parse");
import pool from "../db.js";
import { chunkText } from "../services/chunker.js";
import { embedTexts } from "../services/embedder.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.post("/upload", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  if (req.file.mimetype !== "application/pdf")
    return res.status(400).json({ error: "File must be a PDF" });

  let parsed;
  try {
    parsed = await pdfParse(req.file.buffer);
  } catch {
    return res.status(422).json({ error: "Failed to parse PDF" });
  }

  const text = parsed.text?.trim();
  if (!text) return res.status(422).json({ error: "PDF contains no extractable text" });

  const chunks = chunkText(text);

  // Generate embeddings for all chunks before touching the DB
  let embeddings;
  try {
    embeddings = await embedTexts(chunks.map((c) => c.text));
  } catch (err) {
    console.error("Embedding failed:", err);
    return res.status(502).json({ error: "Failed to generate embeddings" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows } = await client.query(
      "INSERT INTO documents (filename) VALUES ($1) RETURNING id",
      [req.file.originalname]
    );
    const document_id = rows[0].id;

    for (let i = 0; i < chunks.length; i++) {
      const { text, chunk_index } = chunks[i];
      const vector = `[${embeddings[i].join(",")}]`;
      await client.query(
        "INSERT INTO chunks (document_id, text, chunk_index, embedding) VALUES ($1, $2, $3, $4)",
        [document_id, text, chunk_index, vector]
      );
    }

    await client.query("COMMIT");
    return res.status(201).json({ document_id, chunk_count: chunks.length });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Upload failed:", err);
    return res.status(500).json({ error: "Database error during upload" });
  } finally {
    client.release();
  }
});

export default router;
