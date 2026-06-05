import OpenAI from "openai";
import { config } from "../config.js";

if (!config.openAiKey) throw new Error("OPENAI_API_KEY is not set");

const openai = new OpenAI({ apiKey: config.openAiKey });

const MODEL = "gpt-4o-mini";

/**
 * Streams an LLM answer to an Express response using Server-Sent Events.
 * Sends `data: <token>\n\n` for each chunk, then `data: [DONE]\n\n`.
 *
 * @param {string} question
 * @param {string[]} contextChunks  - top-k text chunks from pgvector
 * @param {import("express").Response} res
 */
export async function streamAnswer(question, contextChunks, res) {
  const context = contextChunks
    .map((text, i) => `[${i + 1}] ${text}`)
    .join("\n\n");

  const systemPrompt = `You are a helpful assistant. Answer the user's question using ONLY the context provided below. If the answer is not in the context, say "I don't have enough information to answer that."

Context:
${context}`;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const stream = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: question },
    ],
    stream: true,
  });

  for await (const chunk of stream) {
    const token = chunk.choices[0]?.delta?.content;
    if (token) res.write(`data: ${JSON.stringify(token)}\n\n`);
  }

  res.write("data: [DONE]\n\n");
  res.end();
}
