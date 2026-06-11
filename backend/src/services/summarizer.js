import OpenAI from "openai";
import { config } from "../config.js";

const openai = new OpenAI({ apiKey: config.openAiKey });
const MODEL = "gpt-4o-mini";

/**
 * Produces an updated rolling summary of the conversation.
 * The old summary (may be empty on first turn) is compressed together with
 * the latest exchange into a single concise paragraph.
 *
 * @param {string} oldSummary   - previous chats.summary (empty string on first turn)
 * @param {string} userMessage  - the user's question just answered
 * @param {string} assistantMessage - the assistant's reply just streamed
 * @returns {Promise<string>} updated summary text
 */
export async function updateSummary(oldSummary, userMessage, assistantMessage) {
  const previousContext = oldSummary.trim()
    ? `Previous summary:\n${oldSummary}\n\n`
    : "";

  const prompt = `${previousContext}Latest exchange:
User: ${userMessage}
Assistant: ${assistantMessage}

Produce a concise running summary of this conversation in a single paragraph. Preserve: topics discussed, key facts, numbers, entities, and any unresolved questions. Drop redundant phrasing. Maximum 600 tokens. Do not include any preamble — output only the summary text.`;

  const response = await openai.chat.completions.create({
    model: MODEL,
    messages: [{ role: "user", content: prompt }],
    stream: false,
    max_tokens: 650,
  });

  return response.choices[0]?.message?.content?.trim() ?? oldSummary;
}
