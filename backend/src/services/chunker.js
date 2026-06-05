const CHUNK_SIZE = 700;
const OVERLAP = 100;

/**
 * Splits text into overlapping chunks.
 * @param {string} text
 * @returns {{ text: string, chunk_index: number }[]}
 */
export function chunkText(text) {
  const chunks = [];
  let start = 0;
  let index = 0;

  while (start < text.length) {
    const end = start + CHUNK_SIZE;
    chunks.push({ text: text.slice(start, end).trim(), chunk_index: index });
    start = end - OVERLAP;
    index++;
  }

  return chunks.filter((c) => c.text.length > 0);
}
