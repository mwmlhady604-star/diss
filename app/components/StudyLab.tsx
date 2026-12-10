"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { narrationKey } from "../lib/narration";
import recordings from "../lib/narration-manifest.json";
import { BookMarked, Check, ExternalLink, FileText, ListChecks, NotebookPen, Square, Trash2, Volume2, X } from "lucide-react";
import type { OrganId } from "../lib/anatomy-data";
import type { Organ } from "../i18n/merge";
import { format, type UiDictionary } from "../i18n/types";
import { encyclopediaUrl, textbookChapter, type LabDictionary } from "../i18n/lab";

// ------------------------------------------------------------------ voice

/** Browsers fill the voice list asynchronously; subscribe so the UI knows. */
function subscribeVoices(callback: () => void) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return () => {};
  window.speechSynthesis.addEventListener("voiceschanged", callback);
  return () => window.speechSynthesis.removeEventListener("voiceschanged", callback);
}

function voicesSnapshot() {
  return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis.getVoices().length : 0;
}

/**
 * Narration through the Web Speech API. The voice follows the page language,
 * so switching to Arabic switches the explanation to an Arabic voice.
 */
export function useNarrator(lang: string) {
  const voiceCount = useSyncExternalStore(subscribeVoices, voicesSnapshot, () => 0);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const locale = lang.split("-")[0].toLowerCase();
  // Recorded narrations play the same natural voice on every device; the
  // browser's own voice is only the fallback for text without a recording.
  const recorded = useMemo(
    () => new Set<string>((recordings as Record<string, string[]>)[locale] ?? []),
    [locale],
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const voice = useMemo(() => {
    if (!voiceCount) return null;
    const all = window.speechSynthesis.getVoices();
    const base = lang.split("-")[0].toLowerCase();
    const matches = all.filter((item) => item.lang.toLowerCase().replace("_", "-").startsWith(base));
    // Prefer the exact regional voice, then any "natural"/online voice.
    return (
      matches.find((item) => item.lang.toLowerCase() === lang.toLowerCase() && /natural|online/i.test(item.name)) ??
      matches.find((item) => /natural|online|google/i.test(item.name)) ??
      matches[0] ??
      null
    );
  }, [voiceCount, lang]);

  const silence = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  const stop = useCallback(() => {
    silence();
    setSpeakingKey(null);
  }, [silence]);

  const speakWithBrowser = useCallback((key: string, text: string) => {
    if (!("speechSynthesis" in window)) {
      setSpeakingKey((current) => (current === key ? null : current));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voice?.lang ?? lang;
    if (voice) utterance.voice = voice;
    utterance.rate = 0.98;
    utterance.onend = () => setSpeakingKey((current) => (current === key ? null : current));
    utterance.onerror = () => setSpeakingKey((current) => (current === key ? null : current));
    window.speechSynthesis.speak(utterance);
  }, [voice, lang]);

  const speak = useCallback((key: string, text: string) => {
    silence();
    setSpeakingKey(key);
    const file = narrationKey(text);
    if (!recorded.has(file)) {
      speakWithBrowser(key, text);
      return;
    }
    const audio = new Audio(`/audio/${locale}/${file}.mp3`);
    audioRef.current = audio;
    const done = () => {
      if (audioRef.current === audio) audioRef.current = null;
      setSpeakingKey((current) => (current === key ? null : current));
    };
    audio.onended = done;
    audio.onerror = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      speakWithBrowser(key, text);
    };
    audio.play().catch(() => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      speakWithBrowser(key, text);
    });
  }, [silence, recorded, locale, speakWithBrowser]);

  // Never keep talking about an organ the learner has left.
  useEffect(() => stop, [stop]);

  const hasRecordings = recorded.size > 0;
  return {
    speak,
    stop,
    speakingKey,
    missingVoice: !hasRecordings && voiceCount > 0 && !voice,
    supported: hasRecordings || voiceCount > 0,
  };
}

export function ListenButton({
  id, text, narrator, lab, compact = false,
}: {
  id: string;
  text: string;
  narrator: ReturnType<typeof useNarrator>;
  lab: LabDictionary;
  compact?: boolean;
}) {
  const active = narrator.speakingKey === id;
  return (
    <button
      type="button"
      className={`listen-button ${active ? "active" : ""} ${compact ? "compact" : ""}`}
      onClick={() => (active ? narrator.stop() : narrator.speak(id, text))}
      aria-pressed={active}
      title={narrator.missingVoice ? lab.noVoice : active ? lab.stop : lab.listen}
    >
      {active ? <Square size={compact ? 11 : 13} fill="currentColor" /> : <Volume2 size={compact ? 12 : 15} />}
      {!compact && <span>{active ? lab.stop : lab.listen}</span>}
    </button>
  );
}

export { narrationFor, hotspotNarration } from "../lib/narration";

// ------------------------------------------------------------------ sources

export function SourcesBlock({ organ, lab, locale }: { organ: Organ; lab: LabDictionary; locale: string }) {
  return (
    <div className="sources-block" data-reveal>
      <h2><BookMarked size={14} /> {lab.sources}</h2>
      <p>{lab.sourcesNote}</p>
      <ul>
        <li>
          <a href={textbookChapter[organ.id]} target="_blank" rel="noreferrer">
            {lab.textbook} <ExternalLink size={11} />
          </a>
        </li>
        <li>
          <a href={encyclopediaUrl(locale, organ.name)} target="_blank" rel="noreferrer">
            {lab.encyclopedia}: {organ.name} <ExternalLink size={11} />
          </a>
        </li>
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ notes

export type Note = { id: string; organId: OrganId; text: string; kind: "note" | "summary"; at: number };
const NOTES_KEY = "anatomy-atelier-notes";

export function useNotes() {
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(NOTES_KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (Array.isArray(saved)) setNotes(saved);
    } catch {
      /* a corrupt store just starts empty */
    }
  }, []);
  const persist = (next: Note[]) => {
    setNotes(next);
    try {
      window.localStorage.setItem(NOTES_KEY, JSON.stringify(next));
    } catch {
      /* private mode: notes live for this visit only */
    }
  };
  return {
    notes,
    add: (organId: OrganId, text: string, kind: Note["kind"] = "note") =>
      persist([{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, organId, text, kind, at: Date.now() }, ...notes]),
    remove: (id: string) => persist(notes.filter((note) => note.id !== id)),
  };
}

export function summaryFor(organ: Organ, t: UiDictionary, lab: LabDictionary) {
  return [
    `${lab.summaryTitle}: ${organ.name} — ${organ.poetic}`,
    `• ${t.info.function}: ${organ.function}`,
    `• ${t.info.location}: ${organ.location}`,
    `• ${t.info.size}: ${organ.size} · ${t.info.weight}: ${organ.weight}`,
    `• ${t.info.bloodSupply}: ${organ.bloodSupply}`,
    `• ${t.info.medical}: ${organ.medical}`,
    ...organ.hotspots.map((hotspot) => `• ${hotspot.label}: ${hotspot.detail}`),
  ].join("\n");
}

export function NotesPanel({
  organ, organById, t, lab, notesApi, onClose, onQuiz,
}: {
  organ: Organ;
  organById: Record<OrganId, Organ>;
  t: UiDictionary;
  lab: LabDictionary;
  notesApi: ReturnType<typeof useNotes>;
  onClose: () => void;
  onQuiz: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [scope, setScope] = useState<"organ" | "all">("organ");
  const visible = notesApi.notes.filter((note) => scope === "all" || note.organId === organ.id);
  const save = () => {
    const text = draft.trim();
    if (!text) return;
    notesApi.add(organ.id, text);
    setDraft("");
  };

  return (
    <aside className="notes-panel" role="dialog" aria-label={lab.notes.title}>
      <header>
        <h2><NotebookPen size={17} /> {lab.notes.title}</h2>
        <button type="button" onClick={onClose} aria-label={lab.notes.close}><X size={17} /></button>
      </header>
      <div className="notes-scope" role="tablist">
        <button type="button" role="tab" aria-selected={scope === "organ"} className={scope === "organ" ? "active" : ""} onClick={() => setScope("organ")}>{lab.notes.thisOrgan}: {organ.name}</button>
        <button type="button" role="tab" aria-selected={scope === "all"} className={scope === "all" ? "active" : ""} onClick={() => setScope("all")}>{lab.notes.all}</button>
      </div>
      <div className="sticky-note composer">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={format(lab.notes.placeholder, { organ: organ.name })}
          rows={3}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) save();
          }}
        />
        <div className="notes-actions">
          <button type="button" onClick={save} disabled={!draft.trim()}><Check size={14} /> {lab.notes.add}</button>
          <button type="button" onClick={() => notesApi.add(organ.id, summaryFor(organ, t, lab), "summary")}><FileText size={14} /> {lab.notes.summary}</button>
          <button type="button" className="quiz-cta" onClick={onQuiz}><ListChecks size={14} /> {lab.notes.quiz}</button>
        </div>
      </div>
      <div className="notes-list">
        {visible.length === 0 && <p className="notes-empty">{lab.notes.empty}</p>}
        {visible.map((note) => (
          <article key={note.id} className={`sticky-note ${note.kind}`}>
            <header>
              <b>{organById[note.organId]?.name ?? note.organId}</b>
              <time dateTime={new Date(note.at).toISOString()}>{new Date(note.at).toLocaleDateString()}</time>
              <button type="button" onClick={() => notesApi.remove(note.id)} aria-label={lab.notes.remove}><Trash2 size={13} /></button>
            </header>
            <p>{note.text}</p>
          </article>
        ))}
      </div>
    </aside>
  );
}

// ------------------------------------------------------------------ lab quiz

type Question = { prompt: string; options: string[]; answer: string };

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Multiple-choice questions built from the organ data itself, so every
 * locale gets a quiz in its own language. Distractors are other organs whose
 * value differs, which keeps every question unambiguous (the liver, pancreas
 * and intestine share a system, for instance).
 */
export function buildQuestions(organ: Organ, organs: Organ[], lab: LabDictionary): Question[] {
  const others = organs.filter((item) => item.id !== organ.id);
  const organQuestion = (key: "function" | "location" | "weight" | "system", template: string): Question | null => {
    const pool = shuffle(others.filter((item) => item[key] !== organ[key])).slice(0, 3);
    if (pool.length < 2) return null;
    return {
      prompt: format(template, { value: organ[key] }),
      options: shuffle([organ.name, ...pool.map((item) => item.name)]),
      answer: organ.name,
    };
  };

  const questions: (Question | null)[] = [
    organQuestion("function", lab.q.function),
    organQuestion("location", lab.q.location),
    organQuestion("weight", lab.q.weight),
    organQuestion("system", lab.q.system),
  ];

  shuffle(organ.hotspots).slice(0, 3).forEach((hotspot) => {
    const pool = shuffle(organ.hotspots.filter((item) => item.id !== hotspot.id)).slice(0, 3);
    if (pool.length < 1 || !hotspot.detail) return;
    questions.push({
      prompt: format(lab.q.structure, { organ: organ.name, value: hotspot.detail }),
      options: shuffle([hotspot.label, ...pool.map((item) => item.label)]),
      answer: hotspot.label,
    });
  });

  const condition = shuffle(organ.conditions)[0];
  if (condition) {
    const pool = shuffle(others.filter((item) => !item.conditions.includes(condition))).slice(0, 3);
    questions.push({
      prompt: format(lab.q.condition, { value: condition }),
      options: shuffle([organ.name, ...pool.map((item) => item.name)]),
      answer: organ.name,
    });
  }

  return shuffle(questions.filter((item): item is Question => Boolean(item)));
}

export function LabQuiz({
  organ, organs, lab, onClose,
}: {
  organ: Organ;
  organs: Organ[];
  lab: LabDictionary;
  onClose: () => void;
}) {
  const [round, setRound] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const questions = useMemo(() => buildQuestions(organ, organs, lab), [organ, organs, lab, round]);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const question = questions[step];
  const finished = step >= questions.length;

  const choose = (option: string) => {
    if (picked) return;
    setPicked(option);
    if (option === question.answer) setScore((value) => value + 1);
  };
  const next = () => {
    setPicked(null);
    setStep((value) => value + 1);
  };
  const retry = () => {
    setRound((value) => value + 1);
    setStep(0);
    setScore(0);
    setPicked(null);
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="learning-modal lab-quiz" role="dialog" aria-modal="true" aria-labelledby="lab-quiz-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label={lab.lab.close}><X size={18} /></button>
        <span className="modal-icon">?</span>
        <h2 id="lab-quiz-title">{format(lab.lab.title, { organ: organ.name })}</h2>
        {finished ? (
          <>
            <p className="lab-score">{format(lab.lab.score, { score: String(score), total: String(questions.length) })}</p>
            <div className="quiz-summary-actions">
              <button type="button" className="lesson-button" onClick={retry}>{lab.lab.retry}</button>
              <button type="button" onClick={onClose}>{lab.lab.close}</button>
            </div>
          </>
        ) : (
          <>
            <em className="lab-progress">{format(lab.lab.progress, { current: String(step + 1), total: String(questions.length) })}</em>
            <p className="lab-prompt">{question.prompt}</p>
            <div className="lab-options">
              {question.options.map((option) => {
                const state = !picked ? "" : option === question.answer ? "ok" : option === picked ? "no" : "dim";
                return (
                  <button key={option} type="button" className={state} onClick={() => choose(option)} disabled={Boolean(picked)}>
                    {option}
                  </button>
                );
              })}
            </div>
            {picked && (
              <div className={`lab-feedback ${picked === question.answer ? "ok" : "no"}`} role="status">
                {picked === question.answer ? lab.lab.correct : format(lab.lab.wrong, { answer: question.answer })}
              </div>
            )}
            <button type="button" className="lesson-button" onClick={next} disabled={!picked}>
              {step + 1 === questions.length ? lab.lab.finish : lab.lab.next}
            </button>
          </>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ compare

export function CompareLab({
  organ, reference, organs, t, lab, onReference, onClose,
}: {
  organ: Organ;
  reference: Organ;
  organs: Organ[];
  t: UiDictionary;
  lab: LabDictionary;
  onReference: (id: OrganId) => void;
  onClose: () => void;
}) {
  const rows: { label: string; key: "system" | "size" | "weight" | "location" | "bloodSupply" | "function" }[] = [
    { label: lab.compare.system, key: "system" },
    { label: lab.compare.size, key: "size" },
    { label: lab.compare.weight, key: "weight" },
    { label: lab.compare.location, key: "location" },
    { label: lab.compare.bloodSupply, key: "bloodSupply" },
    { label: lab.compare.function, key: "function" },
  ];
  return (
    <section className="compare-lab" aria-label={t.compare.title}>
      <header>
        <h2>{t.compare.title}</h2>
        <label>
          {lab.compare.pick}
          <select value={reference.id} onChange={(event) => onReference(event.target.value as OrganId)}>
            {organs.filter((item) => item.id !== organ.id).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={onClose} aria-label={t.compare.close}><X size={16} /></button>
      </header>
      <table>
        <thead>
          <tr><th />
            <th style={{ "--item-accent": organ.accent } as React.CSSProperties}>{organ.name}</th>
            <th style={{ "--item-accent": reference.accent } as React.CSSProperties}>{reference.name}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.label}</th>
              <td><bdi>{organ[row.key]}</bdi></td>
              <td><bdi>{reference[row.key]}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
