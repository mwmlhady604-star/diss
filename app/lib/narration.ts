import type { Organ } from "../i18n/merge";
import type { UiDictionary } from "../i18n/types";

/** Spoken explanation for an organ. Shared by the page and the script that
 *  records the MP3s, so both always agree on the exact words. */
export function narrationFor(organ: Organ, t: UiDictionary) {
  return [
    `${organ.name}. ${organ.description}`,
    `${t.info.function}: ${organ.function}.`,
    `${t.info.location}: ${organ.location}.`,
    `${t.info.size}: ${organ.size}. ${t.info.weight}: ${organ.weight}.`,
    `${t.info.medical}: ${organ.medical}`,
  ].join(" ");
}

export function hotspotNarration(label: string, detail: string) {
  return `${label}. ${detail}`;
}

/** File name of a recorded narration: FNV-1a of the text, so editing the
 *  words makes the old recording unused instead of wrong. */
export function narrationKey(text: string) {
  let hash = 0x811c9dc5;
  for (const char of text.trim()) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
