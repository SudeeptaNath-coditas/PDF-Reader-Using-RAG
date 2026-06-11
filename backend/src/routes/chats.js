import { Router } from "express";
import pool from "../db.js";

const router = Router();

/**
 * POST /chats
 * Body: { document_id }
 * Creates a new chat session for a document and returns the chat_id.
 */
router.post("/", async (req, res) => {
  const { document_id } = req.body ?? {};

  if (!document_id) return res.status(400).json({ error: "document_id is required" });

  const { rows: docRows } = await pool.query(
    "SELECT id FROM documents WHERE id = $1",
    [document_id]
  ).catch(() => ({ rows: [] }));

  if (docRows.length === 0)
    return res.status(404).json({ error: "document not found" });

  try {
    const { rows } = await pool.query(
      "INSERT INTO chats (document_id) VALUES ($1) RETURNING id, created_at",
      [document_id]
    );
    return res.status(201).json({ chat_id: rows[0].id, created_at: rows[0].created_at });
  } catch (err) {
    console.error("Failed to create chat:", err);
    return res.status(500).json({ error: "Failed to create chat" });
  }
});

/**
 * GET /chats/:id/messages
 * Returns all messages for a chat ordered oldest-first.
 */
router.get("/:id/messages", async (req, res) => {
  const { id } = req.params;

  try {
    const { rows: chatRows } = await pool.query(
      "SELECT id FROM chats WHERE id = $1",
      [id]
    );
    if (chatRows.length === 0)
      return res.status(404).json({ error: "chat not found" });

    const { rows } = await pool.query(
      `SELECT role, content, created_at
       FROM messages
       WHERE chat_id = $1
       ORDER BY created_at ASC`,
      [id]
    );
    return res.json({ messages: rows });
  } catch (err) {
    console.error("Failed to fetch messages:", err);
    return res.status(500).json({ error: "Failed to fetch messages" });
  }
});

export default router;
