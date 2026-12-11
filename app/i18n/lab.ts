import type { OrganId } from "../lib/anatomy-data";
import type { AtlasPart } from "../lib/three/atlas";

/**
 * Copy for the study-lab features (dissection, labels, voice, notes, quiz,
 * sources). Kept apart from `UiDictionary` so the twelve existing locale files
 * stay untouched: English and Arabic are written out, every other locale falls
 * back to English until it is translated.
 */
export type LabDictionary = {
  dissect: string; dissectHint: string; assembled: string; separated: string;
  dissectTitle: string; depth: string; activity: string;
  modes: { external: string; front: string; top: string; side: string; explode: string };
  annotations: string; transparency: string; singlePiece: string;
  labels: string; fullscreen: string; exitFullscreen: string;
  listen: string; stop: string; noVoice: string;
  sources: string; sourcesNote: string; textbook: string; encyclopedia: string; readMore: string;
  notes: { title: string; empty: string; placeholder: string; add: string; summary: string; remove: string; close: string; quiz: string; all: string; thisOrgan: string };
  summaryTitle: string;
  lab: { title: string; start: string; next: string; finish: string; score: string; retry: string; close: string; progress: string; correct: string; wrong: string };
  q: { function: string; location: string; weight: string; system: string; structure: string; condition: string };
  compare: { pick: string; attribute: string; system: string; size: string; weight: string; location: string; bloodSupply: string; function: string };
  layers: {
    title: string; hint: string; inside: string; showAll: string; groups: { cortex: string; deep: string; stem: string };
    realModel: string; credit: string; show: string; hide: string;
  };
  parts: Record<AtlasPart, string>;
};

const en: LabDictionary = {
  dissect: "Dissect", dissectHint: "Pull the specimen apart into its structures",
  assembled: "Assembled", separated: "Separated",
  dissectTitle: "Dissection mode", depth: "Cut depth", activity: "Live activity",
  modes: { external: "External", front: "Front section", top: "Cross section", side: "Sagittal section", explode: "Explode" },
  annotations: "Illustrative views", transparency: "Transparency",
  singlePiece: "The model is one piece: slices paint the tissue a real cut would expose.",
  labels: "Labels", fullscreen: "Fullscreen", exitFullscreen: "Exit fullscreen",
  listen: "Listen", stop: "Stop", noVoice: "No voice for this language is installed in your browser.",
  sources: "Sources", sourcesNote: "Explanations are based on these open medical references.",
  textbook: "OpenStax Anatomy & Physiology 2e", encyclopedia: "Wikipedia", readMore: "Read more",
  notes: {
    title: "My notes", empty: "No notes yet. Write one, or add an automatic summary.",
    placeholder: "Write a note about the {organ}…", add: "Add note", summary: "Add summary",
    remove: "Delete note", close: "Close notes", quiz: "Quiz me", all: "All organs", thisOrgan: "This organ",
  },
  summaryTitle: "Summary",
  lab: {
    title: "{organ} lab quiz", start: "Start", next: "Next", finish: "Finish",
    score: "{score} of {total} correct", retry: "Try again", close: "Close",
    progress: "Question {current} of {total}", correct: "Correct!", wrong: "The answer is: {answer}",
  },
  q: {
    function: "Which organ has this function: “{value}”?",
    location: "Which organ is located here: “{value}”?",
    weight: "Which organ weighs about {value}?",
    system: "Which organ belongs to: {value}?",
    structure: "Which structure of the {organ} matches: “{value}”?",
    condition: "“{value}” is a condition of which organ?",
  },
  compare: {
    pick: "Compare with", attribute: "", system: "System", size: "Size", weight: "Weight",
    location: "Location", bloodSupply: "Blood supply", function: "Function",
  },
  layers: {
    title: "Layers", hint: "Fade or hide a structure to see what lies beneath it. Click any part to name it.",
    inside: "See inside", showAll: "Show all",
    groups: { cortex: "Cerebral cortex", deep: "Deep structures", stem: "Brainstem & cerebellum" },
    realModel: "Built from real segmented anatomy: every structure is its own piece.",
    credit: "Model: BodyParts3D, © DBCLS, CC BY 4.0", show: "Show", hide: "Hide",
  },
  parts: {
    frontal: "Frontal lobe", parietal: "Parietal lobe", temporal: "Temporal lobe", occipital: "Occipital lobe",
    insula: "Insula", limbic: "Cingulate & parahippocampal gyri", hippocampus: "Hippocampus",
    whiteMatter: "White matter", internalCapsule: "Internal capsule", ventricles: "Ventricles",
    diencephalon: "Hypothalamus & epithalamus", midbrain: "Midbrain", pons: "Pons",
    medulla: "Medulla oblongata", cerebellum: "Cerebellum",
  },
};

const ar: LabDictionary = {
  dissect: "تشريح", dissectHint: "فكّك العيّنة إلى أجزائها",
  assembled: "مُجمّع", separated: "مُفكّك",
  dissectTitle: "وضع التشريح", depth: "عمق القطع", activity: "نشاط حي",
  modes: { external: "خارجي", front: "مقطع أمامي", top: "مقطع عرضي", side: "مقطع سهمي", explode: "تفكيك" },
  annotations: "العروض التوضيحية", transparency: "الشفافية",
  singlePiece: "المجسم قطعة واحدة؛ المقاطع ترسم الأنسجة التي يكشفها القطع الحقيقي.",
  labels: "التسميات", fullscreen: "ملء الشاشة", exitFullscreen: "إنهاء ملء الشاشة",
  listen: "استمع", stop: "إيقاف", noVoice: "لا يوجد صوت لهذه اللغة مثبّت في متصفحك.",
  sources: "المصادر", sourcesNote: "الشروحات مبنية على هذه المراجع الطبية المفتوحة.",
  textbook: "OpenStax علم التشريح ووظائف الأعضاء", encyclopedia: "ويكيبيديا", readMore: "اقرأ المزيد",
  notes: {
    title: "ملاحظاتي", empty: "لا توجد ملاحظات بعد. اكتب ملاحظة أو أضف ملخصاً تلقائياً.",
    placeholder: "اكتب ملاحظة عن {organ}…", add: "إضافة ملاحظة", summary: "إضافة ملخص",
    remove: "حذف الملاحظة", close: "إغلاق الملاحظات", quiz: "اختبرني", all: "كل الأعضاء", thisOrgan: "هذا العضو",
  },
  summaryTitle: "ملخص",
  lab: {
    title: "اختبار مختبر {organ}", start: "ابدأ", next: "التالي", finish: "إنهاء",
    score: "{score} من {total} صحيحة", retry: "أعد المحاولة", close: "إغلاق",
    progress: "السؤال {current} من {total}", correct: "صحيح!", wrong: "الإجابة الصحيحة: {answer}",
  },
  q: {
    function: "أي عضو وظيفته: «{value}»؟",
    location: "أي عضو موقعه: «{value}»؟",
    weight: "أي عضو وزنه تقريباً {value}؟",
    system: "أي عضو ينتمي إلى: {value}؟",
    structure: "أي جزء من {organ} يطابق: «{value}»؟",
    condition: "«{value}» حالة مرضية تصيب أي عضو؟",
  },
  compare: {
    pick: "قارن مع", attribute: "", system: "الجهاز", size: "الحجم", weight: "الوزن",
    location: "الموقع", bloodSupply: "التروية الدموية", function: "الوظيفة",
  },
  layers: {
    title: "الطبقات", hint: "اجعل أي جزء شفافاً أو أخفِه لترى ما تحته. انقر على أي جزء لمعرفة اسمه.",
    inside: "عرض الداخل", showAll: "إظهار الكل",
    groups: { cortex: "القشرة المخية", deep: "التراكيب العميقة", stem: "جذع الدماغ والمخيخ" },
    realModel: "مبني من تشريح حقيقي مُقسّم: كل تركيب قطعة مستقلة.",
    credit: "المجسم: BodyParts3D، © DBCLS، رخصة CC BY 4.0", show: "إظهار", hide: "إخفاء",
  },
  parts: {
    frontal: "الفص الجبهي", parietal: "الفص الجداري", temporal: "الفص الصدغي", occipital: "الفص القذالي",
    insula: "الفص الجزيري", limbic: "التلفيف الحزامي وجار الحُصين", hippocampus: "الحُصين",
    whiteMatter: "المادة البيضاء", internalCapsule: "المحفظة الداخلية", ventricles: "البطينات الدماغية",
    diencephalon: "الوطاء وفوق المهاد", midbrain: "الدماغ المتوسط", pons: "الجسر",
    medulla: "النخاع المستطيل", cerebellum: "المخيخ",
  },
};

const labs: Record<string, LabDictionary> = { en, ar };

export function getLab(locale: string): LabDictionary {
  return labs[locale] ?? en;
}

/** OpenStax Anatomy & Physiology 2e chapter for each organ (CC BY 4.0). */
const OPENSTAX = "https://openstax.org/books/anatomy-and-physiology-2e/pages/";
export const textbookChapter: Record<OrganId, string> = {
  heart: `${OPENSTAX}19-1-heart-anatomy`,
  brain: `${OPENSTAX}13-2-the-central-nervous-system`,
  lungs: `${OPENSTAX}22-2-the-lungs`,
  liver: `${OPENSTAX}23-6-accessory-organs-in-digestion-the-liver-pancreas-and-gallbladder`,
  kidneys: `${OPENSTAX}25-3-gross-anatomy-of-the-kidney`,
  eyeball: `${OPENSTAX}14-1-sensory-perception`,
  intestine: `${OPENSTAX}23-5-the-small-and-large-intestines`,
  pancreas: `${OPENSTAX}23-6-accessory-organs-in-digestion-the-liver-pancreas-and-gallbladder`,
  skin: `${OPENSTAX}5-1-layers-of-the-skin`,
};

/** Wikipedia in the reader's language; every locale code here is a live edition. */
export function encyclopediaUrl(locale: string, term: string) {
  return `https://${locale}.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(term)}`;
}
