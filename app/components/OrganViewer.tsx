"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Box,
  CircleDashed,
  Layers3,
  Maximize2,
  RotateCcw,
  ScanLine,
  Search,
  Check,
  Crosshair,
  ExternalLink,
  Eye,
  EyeOff,
  Orbit,
  Minimize2,
  Scissors,
  Sparkles,
  Tags,
  X,
} from "lucide-react";
import { encyclopediaUrl, type LabDictionary } from "../i18n/lab";
import { ListenButton, type useNarrator } from "./StudyLab";
import type { Hotspot, Organ } from "../i18n/merge";
import { format, type UiDictionary } from "../i18n/types";
import type { AnatomyViewer } from "../lib/three/viewer";
import { organStructures } from "../lib/anatomy-data";
import { ATLAS_LAYERS, atlasColor, type AtlasPart } from "../lib/three/atlas";

type Props = {
  organ: Organ;
  t: UiDictionary;
  autoRotate: boolean;
  onAutoRotate: (enabled: boolean) => void;
  compare: boolean;
  onCompare: () => void;
  quizActive: boolean;
  onQuizExit: () => void;
  lab: LabDictionary;
  narrator: ReturnType<typeof useNarrator>;
  locale: string;
  /** Dissection panel, shared with the "Dissect" tab in the top nav. */
  dissectOpen: boolean;
  onDissectOpen: (open: boolean) => void;
  /** Live-activity simulation, shared with the "Simulation" tab in the top nav. */
  activity: boolean;
  onActivity: (enabled: boolean) => void;
};

/** Fisher–Yates. The quiz asks for every structure once, in a fresh order. */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

type PickRef = { current: (hotspot: Hotspot) => void };

/**
 * The labelling quiz. Owns its own round state and is mounted with a `key` per
 * organ, so switching specimens restarts it without a resetting effect.
 */
function LabelQuiz({
  hotspots, t, pickRef, flash, screenY, onExit,
}: {
  hotspots: Hotspot[];
  t: UiDictionary;
  pickRef: PickRef;
  flash: (id: string, correct: boolean) => void;
  screenY: (id: string) => number | null;
  onExit: () => void;
}) {
  const [seed, setSeed] = useState(0);
  const [step, setStep] = useState(0);
  const [score, setScore] = useState(0);
  const [answer, setAnswer] = useState<{ correct: boolean; picked: string; target: string; atTop: boolean } | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const order = useMemo(() => shuffle(hotspots), [hotspots, seed]);
  const target = order[step];
  const finished = step >= order.length;

  // Refreshed after every render so the viewer's long-lived callback always
  // sees the current question. Writing a ref in an effect is safe; writing one
  // during render is not.
  useEffect(() => {
    pickRef.current = (hotspot) => {
      if (!target || answer) return;   // ignore extra clicks while feedback shows
      const correct = hotspot.id === target.id;
      flash(hotspot.id, correct);
      // A miss also marks where the answer actually was — otherwise the learner
      // is told they were wrong but never shown the right structure.
      if (!correct) flash(target.id, true);
      // Sit the card on the opposite half from the structure being revealed —
      // otherwise the panel hides the dot it is telling the learner to look at.
      const revealed = screenY(correct ? hotspot.id : target.id);
      setAnswer({ correct, picked: hotspot.label, target: target.label, atTop: (revealed ?? 0) > 0.55 });
      setResults((list) => [...list, correct]);
      if (correct) setScore((value) => value + 1);
      window.setTimeout(() => {
        setAnswer(null);
        setStep((value) => value + 1);
      }, correct ? 1200 : 2400);   // a miss carries more to read
    };
  });

  const retry = () => {
    setStep(0);
    setScore(0);
    setAnswer(null);
    setResults([]);
    setSeed((value) => value + 1);
  };

  return (
    <>
      {target && (
        <div className="quiz-bar" role="status" aria-live="polite">
          <div className="quiz-prompt">
            <em>{t.quiz.find}</em>
            <strong>{target.label}</strong>
          </div>
          <div className="quiz-meta">
            <span className="quiz-progress">{format(t.quiz.progress, { current: String(step + 1), total: String(order.length) })}</span>
            <ol className="quiz-pips" aria-hidden>
              {order.map((hotspot, index) => (
                <li
                  key={hotspot.id}
                  className={index < results.length ? (results[index] ? "ok" : "no") : index === step ? "now" : ""}
                />
              ))}
            </ol>
            <small>{t.quiz.hint}</small>
          </div>
          <button type="button" onClick={onExit} aria-label={t.quiz.exit}><X size={16} /></button>
        </div>
      )}

      {answer && (
        <div className={`quiz-answer ${answer.correct ? "ok" : "no"} ${answer.atTop ? "at-top" : ""}`} role="status" aria-live="assertive">
          <span className="quiz-answer-icon">{answer.correct ? <Check size={22} /> : <X size={22} />}</span>
          <div>
            <strong>{answer.correct ? t.quiz.correct : t.quiz.wrong}</strong>
            {answer.correct ? (
              <span>{answer.target}</span>
            ) : (
              <>
                <span>{format(t.quiz.reveal, { label: answer.picked })}</span>
                <span className="quiz-answer-hint">{format(t.quiz.answer, { label: answer.target })}</span>
              </>
            )}
          </div>
        </div>
      )}

      {finished && (
        <div className="quiz-summary" role="dialog" aria-modal="true">
          <span className="modal-icon">{score === order.length ? "★" : "✓"}</span>
          <h2>{t.quiz.done}</h2>
          <p>{format(t.quiz.score, { score: String(score), total: String(order.length) })}</p>
          <div className="quiz-summary-actions">
            <button type="button" className="lesson-button" onClick={retry}>{t.quiz.retry}</button>
            <button type="button" onClick={onExit}>{t.quiz.exit}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** `?authoring=1` is read from the URL without a hydration mismatch. */
function useAuthoringFlag() {
  return useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("authoring") === "1",
    () => false,
  );
}

type DissectMode = "front" | "top" | "side" | "explode";
/** Cards in the dissection panel; `null` is the intact, external view. */
const DISSECT_CARDS: { id: DissectMode | null; key: "external" | DissectMode }[] = [
  { id: null, key: "external" },
  { id: "front", key: "front" },
  { id: "side", key: "side" },
  { id: "top", key: "top" },
  { id: "explode", key: "explode" },
];

export function OrganViewer({
  organ, t, autoRotate, onAutoRotate, compare, onCompare, quizActive, onQuizExit, lab, narrator, locale,
  dissectOpen, onDissectOpen, activity, onActivity,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLElement>(null);
  // One dissection at a time: a cut along a plane, or the exploded view.
  const [dissectMode, setDissectMode] = useState<DissectMode | null>(null);
  const [dissect, setDissect] = useState(0.5);

  const [opacity, setOpacity] = useState(1);
  // The eye's optic axis lies flat, so a horizontal slice shows it whole.
  const defaultCut: DissectMode = organ.id === "eyeball" ? "top" : "front";
  // Opening the panel from anywhere (toolbar or top nav) starts with a cut;
  // closing it puts the specimen back together.
  const [panelWasOpen, setPanelWasOpen] = useState(dissectOpen);
  if (panelWasOpen !== dissectOpen) {
    setPanelWasOpen(dissectOpen);
    setDissectMode(dissectOpen ? defaultCut : null);
    setDissect(0.5);
  }
  const [showLabels, setShowLabels] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const viewerRef = useRef<AnatomyViewer | null>(null);
  const organRef = useRef(organ);
  const autoRotateRef = useRef(autoRotate);
  const canvasLabelRef = useRef(t.viewer.canvas);
  const [selected, setSelected] = useState<Hotspot | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [slowLoad, setSlowLoad] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  // Segmented (atlas) models: real structures that can be faded or hidden.
  const [parts, setParts] = useState<AtlasPart[]>([]);
  const [selectedPart, setSelectedPart] = useState<AtlasPart | null>(null);
  const [partOpacity, setPartOpacity] = useState<Partial<Record<AtlasPart, number>>>({});
  const [hiddenParts, setHiddenParts] = useState<AtlasPart[]>([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const isAtlas = parts.length > 0;

  // Opt-in coordinate probe for placing hotspots — not a user-facing feature.
  const authoring = useAuthoringFlag();
  const authoringRef = useRef(authoring);
  const [authorPoint, setAuthorPoint] = useState<{ x: number; y: number; z: number } | null>(null);
  const [copied, setCopied] = useState(false);

  // The viewer captures its callbacks once, so live handlers go through refs.
  const pickRef = useRef<(hotspot: Hotspot) => void>(() => {});
  const authorRef = useRef<(point: { x: number; y: number; z: number }) => void>(() => {});
  useEffect(() => {
    authorRef.current = setAuthorPoint;
  }, []);
  useEffect(() => {
    authoringRef.current = authoring;
  }, [authoring]);

  // A cached organ is ready almost at once, and flashing a panel for that reads
  // as jank — but on a slow connection a model takes several seconds, and an
  // empty stage for that long feels broken. So the placeholder (the organ's own
  // illustration + a progress bar) appears after a short beat, not a full second.
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlowLoad(true), 250);
    return () => window.clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    organRef.current = organ;
  }, [organ]);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    canvasLabelRef.current = t.viewer.canvas;
    viewerRef.current?.setCanvasLabel(t.viewer.canvas);
  }, [t.viewer.canvas]);

  useEffect(() => {
    let cancelled = false;
    let viewer: AnatomyViewer | null = null;

    void import("../lib/three/viewer").then(({ AnatomyViewer: Viewer }) => {
      if (cancelled || !mountRef.current) return;
      viewer = new Viewer(mountRef.current, {
        onSelect: setSelected,
        onLoading: (isLoading, value) => {
          setLoading(isLoading);
          setProgress(value);
          if (isLoading) setSlowLoad(false);
        },
        onPick: (hotspot) => pickRef.current(hotspot),
        onAuthorPoint: (point) => authorRef.current(point),
        onParts: (list) => {
          // A new specimen starts with every structure shown.
          setParts(list);
          setPartOpacity({});
          setHiddenParts([]);
          setSelectedPart(null);
          if (!list.length) setLayersOpen(false);
        },
        onPart: setSelectedPart,
      });
      viewerRef.current = viewer;
      viewer.setCanvasLabel(canvasLabelRef.current);
      viewer.setAutoRotate(autoRotateRef.current);
      viewer.setAuthoring(authoringRef.current);
      const current = organRef.current;
      viewer.setOrgan(current.model, current.hotspots, current.accent).catch(() => {
        setLoading(false);
        setProgress(0);
      });
    });

    return () => {
      cancelled = true;
      viewerRef.current = null;
      viewer?.dispose();
    };
  }, []);

  // The viewer drops any dissection when the specimen changes; mirror that.
  const [shownOrgan, setShownOrgan] = useState(organ.id);
  if (shownOrgan !== organ.id) {
    setShownOrgan(organ.id);
    setDissectMode(null);
  }

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (dissectMode === "explode") {
      viewer.setCut(null);
      viewer.setDissection(dissect);
    } else {
      viewer.setDissection(0);
      viewer.setCut(dissectMode, dissect);
    }
  }, [dissectMode, dissect]);

  useEffect(() => viewerRef.current?.setActivity(activity), [activity]);
  // A newly loaded specimen picks the current transparency up after its fade.
  useEffect(() => viewerRef.current?.setOpacity(opacity), [opacity, organ]);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    // Fullscreen is for looking at the specimen big, so name every part.
    setShowLabels(true);
    void shellRef.current?.requestFullscreen?.().catch(() => {});
  };

  const labelsRef = useCallback((node: HTMLDivElement | null) => {
    viewerRef.current?.attachLabels(node);
  }, []);

  useEffect(() => {
    viewerRef.current?.setOrgan(organ.model, organ.hotspots, organ.accent).catch(() => {
      setLoading(false);
      setProgress(0);
    });
  }, [organ]);

  // Once this organ is on screen, quietly prepare the next ones in the library
  // (hidden, in the asset cache) so opening them is instant instead of another
  // multi-second download + decode. Fewer on low-memory phones, none on
  // data saver; the asset cache caps how many organs stay in memory.
  useEffect(() => {
    if (loading) return;
    const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return;
    const count = (nav.deviceMemory ?? 4) < 4 ? 1 : 2;
    const order = organStructures.map((item) => item.model);
    const at = order.indexOf(organ.model);
    const next = Array.from({ length: count }, (_, i) => order[(at + 1 + i) % order.length])
      .filter((url) => url && url !== organ.model);
    const timer = window.setTimeout(() => next.forEach((url) => viewerRef.current?.warm(url)), 1500);
    return () => window.clearTimeout(timer);
  }, [loading, organ.model]);

  // A spinning specimen makes "click the mitral valve" a game of chance, so the
  // quiz holds the model still and restores the user's setting on exit.
  useEffect(() => viewerRef.current?.setAutoRotate(autoRotate && !quizActive), [autoRotate, quizActive]);
  useEffect(() => viewerRef.current?.setQuizMode(quizActive), [quizActive]);
  useEffect(() => viewerRef.current?.setAuthoring(authoring), [authoring]);


  // The viewer drives the callout's position directly, so a spinning model
  // never costs a React render.
  const calloutRef = useCallback((node: HTMLDivElement | null) => {
    viewerRef.current?.attachCallout(node);
  }, []);

  const handleTool = (tool: string) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (tool === "rotate") onAutoRotate(!autoRotate);
    if (tool === "zoom") viewer.zoom(-1);
    if (tool === "isolate") setActiveTool(viewer.toggleIsolate() ? tool : null);
    if (tool === "section") {
      setDissectMode(dissectMode === "top" ? null : "top");
      setDissect(0.5);
    }
    if (tool === "layers") {
      if (isAtlas) setLayersOpen(!layersOpen);
      else setActiveTool(viewer.toggleLayers() ? tool : null);
    }
    if (tool === "compare") onCompare();
    if (tool === "dissect") onDissectOpen(!dissectOpen);
    if (tool === "activity") onActivity(!activity);
    if (tool === "labels") setShowLabels(!showLabels);
    if (tool === "fullscreen") toggleFullscreen();
    if (tool === "reset") {
      viewer.reset();
      setActiveTool(null);
      setDissectMode(null);
      onDissectOpen(false);
      onActivity(false);
      setOpacity(1);
      viewer.resetParts();
      setPartOpacity({});
      setHiddenParts([]);
      viewer.clearPart();
    }
  };

  const changePartOpacity = (part: AtlasPart, value: number) => {
    viewerRef.current?.setPartOpacity(part, value);
    setPartOpacity((current) => ({ ...current, [part]: value }));
  };

  const togglePart = (part: AtlasPart) => {
    const hidden = hiddenParts.includes(part);
    viewerRef.current?.setPartVisible(part, hidden);
    setHiddenParts((current) => (hidden ? current.filter((item) => item !== part) : [...current, part]));
  };

  /** Ghost the cortex and white matter so the deep structures show. */
  const seeInside = () => {
    const ghosts: Partial<Record<AtlasPart, number>> = {
      frontal: 0.14, parietal: 0.14, temporal: 0.14, occipital: 0.14, insula: 0.2, limbic: 0.3,
      whiteMatter: 0.12, internalCapsule: 0.5,
    };
    const next: Partial<Record<AtlasPart, number>> = {};
    parts.forEach((part) => {
      const value = ghosts[part] ?? 1;
      viewerRef.current?.setPartOpacity(part, value);
      next[part] = value;
    });
    setPartOpacity(next);
  };

  const showAllParts = () => {
    viewerRef.current?.resetParts();
    setPartOpacity({});
    setHiddenParts([]);
  };

  const tools = [
    { id: "rotate", label: t.tools.rotate, icon: RotateCcw },
    { id: "zoom", label: t.tools.zoom, icon: Search },
    { id: "isolate", label: t.tools.isolate, icon: CircleDashed },
    { id: "section", label: t.tools.section, icon: ScanLine },
    { id: "layers", label: t.tools.layers, icon: Layers3 },
    { id: "dissect", label: lab.dissect, icon: Scissors },
    { id: "labels", label: lab.labels, icon: Tags },
    { id: "activity", label: lab.activity, icon: Orbit },
    { id: "fullscreen", label: fullscreen ? lab.exitFullscreen : lab.fullscreen, icon: fullscreen ? Minimize2 : Maximize2 },
    { id: "compare", label: t.tools.compare, icon: Box },
    { id: "reset", label: t.tools.reset, icon: RotateCcw },
  ];
  const isActive = (id: string) =>
    activeTool === id ||
    (id === "compare" && compare) ||
    (id === "dissect" && dissectOpen) ||
    (id === "section" && dissectMode === "top") ||
    (id === "activity" && activity) ||
    (id === "labels" && showLabels) ||
    (id === "layers" && layersOpen) ||
    (id === "fullscreen" && fullscreen);

  return (
    <section ref={shellRef} className={`viewer-shell ${fullscreen ? "is-fullscreen" : ""}`} aria-label={format(t.viewer.title, { organ: organ.name })}>
      <div className="viewer-glow" style={{ "--organ-accent": organ.accent } as React.CSSProperties} />
      <div ref={mountRef} className="three-mount" />

      <div className="viewer-tools" aria-label={t.tools.label}>
        {tools.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`tool-button ${isActive(id) ? "active" : ""}`}
            onClick={() => handleTool(id)}
            aria-pressed={isActive(id)}
            title={label}
          >
            <Icon size={19} strokeWidth={1.65} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {dissectOpen && (
        <div className="dissect-panel" role="group" aria-label={lab.dissectTitle}>
          <header><Scissors size={14} /> {lab.dissectTitle}</header>
          <div className="dissect-views">
            <label className="dissect-check">
              <input type="checkbox" checked={showLabels} onChange={() => setShowLabels(!showLabels)} />
              <span>{lab.annotations}</span>
            </label>
            <label className="dissect-depth">
              <span>{lab.transparency}</span>
              <input
                type="range"
                min={10}
                max={100}
                value={Math.round(opacity * 100)}
                onChange={(event) => setOpacity(Number(event.target.value) / 100)}
                aria-label={lab.transparency}
              />
              <b><bdi dir="ltr">{Math.round(opacity * 100)}%</bdi></b>
            </label>
            <p>{isAtlas ? lab.layers.realModel : lab.singlePiece}</p>
          </div>
          <div className="dissect-cards">
            {DISSECT_CARDS.map(({ id, key }) => (
              <button
                key={key}
                type="button"
                className={`dissect-card ${dissectMode === id ? "active" : ""}`}
                data-mode={key}
                aria-pressed={dissectMode === id}
                onClick={() => {
                  setDissectMode(id);
                  setDissect(id === "explode" ? 1 : 0.5);
                }}
              >
                <span className="dissect-thumb" style={{ "--cut-accent": organ.accent } as React.CSSProperties}>
                  {organ.illustrated
                    ? <img src={`/anatomy/${organ.id}/thumb.webp`} alt="" />
                    : <i>{organ.icon}</i>}
                  {key === "explode" && organ.illustrated && <img className="half" src={`/anatomy/${organ.id}/thumb.webp`} alt="" />}
                </span>
                <span>{lab.modes[key]}</span>
              </button>
            ))}
          </div>
          {dissectMode && <label className="dissect-depth">
            <span>{dissectMode === "explode" ? lab.separated : lab.depth}</span>
            <input
              type="range"
              min={0}
              max={dissectMode === "explode" ? 100 : 90}
              value={Math.round(dissect * 100)}
              onChange={(event) => setDissect(Number(event.target.value) / 100)}
              aria-label={lab.dissectHint}
            />
            <b><bdi dir="ltr">{Math.round(dissect * 100)}%</bdi></b>
          </label>}
        </div>
      )}

      {isAtlas && layersOpen && !quizActive && (
        <div className="layers-panel" role="group" aria-label={lab.layers.title}>
          <header>
            <Layers3 size={14} /> {lab.layers.title}
            <button type="button" className="layers-close" onClick={() => setLayersOpen(false)} aria-label={t.modal.close}><X size={13} /></button>
          </header>
          <p>{lab.layers.hint}</p>
          <div className="layers-actions">
            <button type="button" onClick={seeInside}>{lab.layers.inside}</button>
            <button type="button" onClick={showAllParts}>{lab.layers.showAll}</button>
          </div>
          <div className="layers-list">
            {ATLAS_LAYERS.map((group) => {
              const present = group.parts.filter((part) => parts.includes(part));
              if (!present.length) return null;
              return (
                <section key={group.id}>
                  <h4>{lab.layers.groups[group.id]}</h4>
                  {present.map((part) => {
                    const hidden = hiddenParts.includes(part);
                    const value = Math.round((partOpacity[part] ?? 1) * 100);
                    return (
                      <div key={part} className={`layer-row ${hidden ? "is-hidden" : ""} ${selectedPart === part ? "is-selected" : ""}`}>
                        <button
                          type="button"
                          className="layer-eye"
                          onClick={() => togglePart(part)}
                          aria-pressed={!hidden}
                          title={hidden ? lab.layers.show : lab.layers.hide}
                        >
                          {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                        <i style={{ background: atlasColor(part) }} />
                        <span>{lab.parts[part]}</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={value}
                          disabled={hidden}
                          onChange={(event) => changePartOpacity(part, Number(event.target.value) / 100)}
                          aria-label={`${lab.parts[part]} ${lab.transparency}`}
                        />
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
          <small className="layers-credit">{lab.layers.credit}</small>
        </div>
      )}

      {selectedPart && !quizActive && (
        <div className="part-card" role="status" style={{ "--hotspot-color": atlasColor(selectedPart) } as React.CSSProperties}>
          <i />
          <b>{lab.parts[selectedPart]}</b>
          <a href={encyclopediaUrl(locale, lab.parts[selectedPart])} target="_blank" rel="noreferrer">
            {lab.readMore} <ExternalLink size={10} />
          </a>
          <button type="button" onClick={() => viewerRef.current?.clearPart()} aria-label={t.modal.close}><X size={13} /></button>
        </div>
      )}

      {showLabels && !quizActive && (
        <div className="label-layer" ref={labelsRef} key={organ.id} aria-hidden>
          {organ.hotspots.map((hotspot) => (
            <span key={hotspot.id} data-hotspot={hotspot.id} style={{ "--hotspot-color": hotspot.color } as React.CSSProperties}>
              {hotspot.label}
            </span>
          ))}
        </div>
      )}

      {!quizActive && !fullscreen && (
      <aside className="tip-note" aria-label={t.viewer.tip}>
        <span><Sparkles size={15} /> {t.viewer.tip}</span>
        <p>{t.viewer.tipDrag}<br />{t.viewer.tipScroll}<br />{t.viewer.tipClick}</p>
      </aside>
      )}

      {selected && !quizActive && (
        <div className="hotspot-callout" ref={calloutRef} data-side="right">
          <div className="callout-body" style={{ "--hotspot-color": selected.color } as React.CSSProperties}>
            <button className="callout-close" type="button" onClick={() => viewerRef.current?.clearSelection()} aria-label={t.modal.close}>
              <X size={13} />
            </button>
            <b>{selected.label}</b>
            <small>{selected.detail}</small>
            <span className="callout-actions">
              <ListenButton id={`hotspot-${selected.id}`} text={`${selected.label}. ${selected.detail}`} narrator={narrator} lab={lab} compact />
              <a href={encyclopediaUrl(locale, selected.label)} target="_blank" rel="noreferrer">
                {lab.readMore} <ExternalLink size={10} />
              </a>
            </span>
          </div>
        </div>
      )}

      {/* Screen-reader equivalent of the dots, which live in the canvas. */}
      <ul className="hotspot-index" aria-label={t.viewer.structures}>
        {organ.hotspots.map((hotspot) => (
          <li key={hotspot.id}>{hotspot.label}: {hotspot.detail}</li>
        ))}
      </ul>

      {quizActive && (
        <LabelQuiz
          key={organ.id}
          hotspots={organ.hotspots}
          t={t}
          pickRef={pickRef}
          flash={(id, correct) => viewerRef.current?.flash(id, correct)}
          screenY={(id) => viewerRef.current?.hotspotScreenY(id) ?? null}
          onExit={onQuizExit}
        />
      )}

      {authoring && (
        <div className="authoring-panel">
          <span><Crosshair size={13} /> authoring</span>
          {authorPoint ? (
            <>
              <code>{`{ id: "", ta: "", position: [${authorPoint.x}, ${authorPoint.y}, ${authorPoint.z}], color: "#ee7c6a" },`}</code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(`{ id: "", ta: "", position: [${authorPoint.x}, ${authorPoint.y}, ${authorPoint.z}], color: "#ee7c6a" },`)
                    .then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1200); });
                }}
              >
                {copied ? "copied" : "copy"}
              </button>
            </>
          ) : (
            <code>click the model to sample a point</code>
          )}
        </div>
      )}

      {loading && slowLoad && (
        <div className="model-loader" role="status" aria-live="polite">
          {/* The organ's illustration stands in for the 3D model while it
              downloads, so the stage is never empty. Hidden if it's missing. */}
          <img
            className="loader-art"
            src={`/anatomy/${organ.id}/organ.webp`}
            alt=""
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
          <strong>{format(t.viewer.loading, { organ: organ.name })}</strong>
          {/* Download done ≠ ready: decoding and the GPU upload of a dense model
              still take a moment, and a bar parked at 100% reads as frozen. So
              past the download the bar turns into an indeterminate sweep. */}
          <div className={`loader-bar${progress >= 1 ? " working" : ""}`} aria-hidden="true">
            <i style={progress >= 1 ? undefined : { width: `${Math.max(8, Math.round(progress * 90))}%` }} />
          </div>
          {progress < 1 && <span>{Math.max(8, Math.round(progress * 90))}%</span>}
        </div>
      )}

      {!quizActive && (
      <button className="auto-rotate" type="button" onClick={() => onAutoRotate(!autoRotate)} aria-pressed={autoRotate}>
        <RotateCcw size={14} /> {t.viewer.autoRotate}
        <span className={`switch ${autoRotate ? "on" : ""}`}><i /></span>
      </button>
      )}

      <div className="view-caption">
        <span>{t.viewer.caption}</span>
        <strong>{organ.scientificName}</strong>
        {isAtlas && <small className="model-credit">{lab.layers.credit}</small>}
      </div>
    </section>
  );
}
