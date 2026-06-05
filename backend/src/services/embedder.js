import OpenAI from "openai";
import { config } from "../config.js";

if (!config.openAiKey) throw new Error("OPENAI_API_KEY is not set");

const openai = new OpenAI({ apiKey: config.openAiKey });

const MODEL = "text-embedding-3-small";
const BATCH_SIZE = 100; // OpenAI allows up to 2048 inputs per request

/**
 * Embeds an array of strings in batches.
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
export async function embedTexts(texts) {
  const embeddings = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const response = await openai.embeddings.create({ model: MODEL, input: batch });
    // results are returned in the same order as input
    const sorted = response.data.sort((a, b) => a.index - b.index);
    embeddings.push(...sorted.map((e) => e.embedding));
  }

  return embeddings;
}
