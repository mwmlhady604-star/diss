/**
 * Lists every spoken explanation for the recorded locales as JSON on stdout:
 *   npx tsx scripts/narration-texts.ts > narration.json
 * scripts/narration_audio.py turns that list into public/audio/<locale>/<key>.mp3.
 */
import { buildOrgans } from "../app/i18n/merge";
import { hotspotNarration, narrationFor, narrationKey } from "../app/lib/narration";

const RECORDED = ["ar", "en"] as const;

const items: { locale: string; key: string; text: string }[] = [];
for (const locale of RECORDED) {
  const { ui } = await import(`../app/i18n/ui/${locale}.ts`);
  const { organs: content } = await import(`../app/i18n/organs/${locale}.ts`);
  for (const organ of buildOrgans(content)) {
    const texts = [narrationFor(organ, ui), ...organ.hotspots.map((h) => hotspotNarration(h.label, h.detail))];
    for (const text of texts) items.push({ locale, key: narrationKey(text), text: text.trim() });
  }
}
process.stdout.write(JSON.stringify(items, null, 1));
