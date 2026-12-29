import "./voice.css";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Pause,
  Play,
  PhoneOff,
  MessageSquareText,
  X,
  Hand,
  ArrowUp,
} from "lucide-react";

type SpeechRecognitionResultItem = {
  isFinal: boolean;
  0: { transcript: string };
};

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: (event: {
    resultIndex: number;
    results: ArrayLike<SpeechRecognitionResultItem>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};

type Engine = new () => Recognition;

type VoicePhase =
  | "listening"
  | "hearing"
  | "thinking"
  | "speaking"
  | "paused"
  | "muted";

type TurnEntry = { role: "user" | "assistant"; text: string };

const LANG_OPTIONS = ["English", "Hindi", "Spanish", "Arabic", "Telugu"];

const LANG_MAP: Record<string, string> = {
  English: "en-IN",
  Hindi: "hi-IN",
  Spanish: "es-ES",
  Arabic: "ar-SA",
  Telugu: "te-IN",
};

const QUICK_PROMPTS = [
  "Find a heart specialist",
  "Compare treatment costs",
  "Flights & hotels",
  "Medical visa checklist",
];

function cleanForSpeech(text: string): string {
  return text
    .replace(/[*_`#>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSpeechChunks(text: string, maxLen = 190): string[] {
  const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    if ((current + " " + s).trim().length <= maxLen) {
      current = (current + " " + s).trim();
    } else {
      if (current) chunks.push(current);
      current = s;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text];
}

function formatTime(totalSeconds: number) {
  const m = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const s = String(totalSeconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

export function VoiceMode({
  lang,
  onLangChange,
  onClose,
  onTurn,
}: {
  lang: string;
  onLangChange?: (next: string) => void;
  onClose: () => void;
  onTurn: (text: string) => Promise<string>;
}) {
  const [phase, setPhase] = useState<VoicePhase>("listening");
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [userCaption, setUserCaption] = useState("");
  const [hasDraft, setHasDraft] = useState(false);
  const [aiCaption, setAiCaption] = useState(
    "Hi, I’m Arvia. Go ahead and speak — I’ll help with specialists, costs, visas, or travel.",
  );
  const [history, setHistory] = useState<TurnEntry[]>([]);
  const [error, setError] = useState("");

  // Keep latest callbacks/props in refs so voice session never restarts mid-sentence
  const onTurnRef = useRef(onTurn);
  const langRef = useRef(lang);
  useEffect(() => {
    onTurnRef.current = onTurn;
  }, [onTurn]);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const mountedRef = useRef(true);
  const phaseRef = useRef<VoicePhase>("listening");
  const mutedRef = useRef(false);
  const pausedRef = useRef(false);
  const turnBusyRef = useRef(false);
  const speakTokenRef = useRef(0);

  const recognitionRef = useRef<Recognition | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const pendingTranscriptRef = useRef("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const drawerEndRef = useRef<HTMLDivElement | null>(null);

  const syncPhase = useCallback((p: VoicePhase) => {
    phaseRef.current = p;
    if (mountedRef.current) setPhase(p);
  }, []);

  const clearSilenceTimer = () => {
    if (silenceTimerRef.current != null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  };

  const stopRecognition = useCallback(() => {
    clearSilenceTimer();
    const r = recognitionRef.current;
    recognitionRef.current = null;
    if (r) {
      try {
        r.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const cancelSpeech = useCallback(() => {
    speakTokenRef.current += 1;
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopMicAudio = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  // Call duration timer
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!pausedRef.current) setElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Close cleanly on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    drawerEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [history, showDrawer]);

  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.getVoices();
    const onVoices = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", onVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", onVoices);
    };
  }, []);

  // 60fps Liquid Harmonic Silk Ribbons (no spiky bars!)
  const startCanvasLoop = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let freqData = new Uint8Array(64);
    let smoothEnergy = 0;
    let t = 0;

    const drawRibbon = (
      cx: number,
      cy: number,
      baseR: number,
      amp: number,
      lobes: number,
      speed: number,
      phaseOffset: number,
      color: string | CanvasGradient,
      alpha: number,
      fillOnly = true,
    ) => {
      const pts = 96;
      ctx.beginPath();
      for (let i = 0; i <= pts; i++) {
        const a = (i / pts) * Math.PI * 2;
        const r =
          baseR +
          Math.sin(a * lobes + t * speed + phaseOffset) * amp +
          Math.cos(a * (lobes + 2) - t * speed * 0.7 + phaseOffset) * (amp * 0.45);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.globalAlpha = alpha;
      if (fillOnly) {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    };

    const render = () => {
      if (!mountedRef.current) return;
      t += 0.025;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;
      const cy = h / 2;
      ctx.clearRect(0, 0, w, h);

      const p = phaseRef.current;
      const analyser = analyserRef.current;

      let targetEnergy = 0.08;
      if (analyser && (p === "listening" || p === "hearing")) {
        if (freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        const bins = Math.floor(freqData.length * 0.6);
        for (let i = 0; i < bins; i++) sum += freqData[i];
        targetEnergy = Math.min(1, (sum / Math.max(1, bins) / 255) * 2.2);
      } else if (p === "speaking") {
        targetEnergy =
          0.42 +
          0.22 * Math.sin(t * 4.1) +
          0.14 * Math.cos(t * 6.3);
      } else if (p === "thinking") {
        targetEnergy = 0.24 + 0.1 * Math.sin(t * 3.0);
      } else {
        targetEnergy = 0.03;
      }

      smoothEnergy += (targetEnergy - smoothEnergy) * 0.16;

      let c1 = "#c8a2ff";
      let c2 = "#8ef0c0";
      let c3 = "#ffc2a3";
      let ring = "rgba(122, 66, 196, 0.35)";

      if (p === "hearing") {
        c1 = "#a66cff";
        c2 = "#68eab2";
        c3 = "#d9b8ff";
        ring = "rgba(104, 51, 207, 0.45)";
      } else if (p === "speaking") {
        c1 = "#5de3ad";
        c2 = "#b58cff";
        c3 = "#7adff2";
        ring = "rgba(28, 154, 113, 0.42)";
      } else if (p === "thinking") {
        c1 = "#ffb082";
        c2 = "#c9a4ff";
        c3 = "#ffe08f";
        ring = "rgba(212, 109, 61, 0.42)";
      } else if (p === "paused" || p === "muted") {
        // Keep the orb softly vibrant even while idle so the screen always feels alive
        c1 = "#d7c3f4";
        c2 = "#c4ecda";
        c3 = "#f2dfd3";
        ring = "rgba(122, 66, 196, 0.22)";
      }

      const unit = Math.min(w, h);
      const baseR = unit * 0.28 + smoothEnergy * unit * 0.065;
      const amp = unit * (0.02 + smoothEnergy * 0.075);

      const speed =
        p === "speaking" ? 2.4 : p === "thinking" ? 2.8 : p === "hearing" ? 2.1 : 0.9;

      // Soft outer halo layers
      drawRibbon(cx, cy, baseR * 1.24, amp * 0.85, 3, speed * 0.75, 0, c1, 0.24);
      drawRibbon(cx, cy, baseR * 1.15, amp * 0.95, 4, -speed * 0.9, 1.4, c2, 0.3);
      drawRibbon(cx, cy, baseR * 1.07, amp * 0.8, 3, speed * 1.1, 2.7, c3, 0.28);

      // Crisp silky orbital line
      drawRibbon(cx, cy, baseR * 1.18, amp * 0.65, 3, speed * 1.2, 0.9, ring, 0.6, false);

      // Vibrant gradient inner aura
      const grad = ctx.createRadialGradient(
        cx - baseR * 0.2,
        cy - baseR * 0.2,
        baseR * 0.1,
        cx,
        cy,
        baseR * 1.08,
      );
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      drawRibbon(
        cx,
        cy,
        baseR * 0.98,
        amp * 0.5,
        4,
        speed,
        0.5,
        grad,
        p === "paused" || p === "muted" ? 0.35 : 0.62,
      );

      ctx.restore();
      rafRef.current = requestAnimationFrame(render);
    };

    rafRef.current = requestAnimationFrame(render);
  }, []);

  const startMicAudio = useCallback(async () => {
    if (streamRef.current || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
    } catch {
      // SpeechRecognition will display permission guidance if mic is blocked
    }
  }, []);

  const startListeningRef = useRef<() => void>(() => {});

  const speakReply = useCallback(
    (text: string) => {
      const spoken = cleanForSpeech(text);
      if (!spoken || !("speechSynthesis" in window)) {
        if (!mutedRef.current && !pausedRef.current && mountedRef.current) {
          startListeningRef.current();
        }
        return;
      }
      cancelSpeech();
      const myToken = speakTokenRef.current;
      syncPhase("speaking");

      const chunks = splitSpeechChunks(spoken);
      const targetLang = LANG_MAP[langRef.current] || "en-IN";
      const prefix = targetLang.slice(0, 2).toLowerCase();
      const voices = window.speechSynthesis.getVoices();
      const preferredVoice =
        voices.find(
          (v) =>
            v.lang.toLowerCase().startsWith(prefix) &&
            /natural|neural|google|aria|samantha|jenny|sonia|neerja/i.test(v.name),
        ) || voices.find((v) => v.lang.toLowerCase().startsWith(prefix));

      const speakChunk = (idx: number) => {
        if (!mountedRef.current || speakTokenRef.current !== myToken) return;
        if (idx >= chunks.length) {
          if (!pausedRef.current && !mutedRef.current) {
            startListeningRef.current();
          } else {
            syncPhase(pausedRef.current ? "paused" : "muted");
          }
          return;
        }
        const utter = new SpeechSynthesisUtterance(chunks[idx]);
        utter.lang = targetLang;
        utter.rate = 1.04;
        utter.pitch = 1.0;
        if (preferredVoice) utter.voice = preferredVoice;
        utter.onend = () => speakChunk(idx + 1);
        utter.onerror = () => {
          if (speakTokenRef.current === myToken && mountedRef.current) {
            if (!pausedRef.current && !mutedRef.current) {
              startListeningRef.current();
            }
          }
        };
        window.speechSynthesis.speak(utter);
      };

      speakChunk(0);
    },
    [cancelSpeech, syncPhase],
  );

  const submitUtterance = useCallback(
    async (utterance: string) => {
      const clean = utterance.trim();
      if (!clean || turnBusyRef.current) return;
      turnBusyRef.current = true;
      pendingTranscriptRef.current = "";
      setHasDraft(false);
      stopRecognition();
      cancelSpeech();
      setUserCaption(clean);
      setHistory((prev) => [...prev, { role: "user", text: clean }]);
      setError("");
      syncPhase("thinking");

      try {
        const reply = await onTurnRef.current(clean);
        if (!mountedRef.current) return;
        setAiCaption(reply);
        setHistory((prev) => [...prev, { role: "assistant", text: reply }]);
        if (pausedRef.current) {
          syncPhase("paused");
        } else {
          speakReply(reply);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not reach Arvia. Please try again.",
        );
        if (!pausedRef.current && !mutedRef.current) {
          startListeningRef.current();
        } else {
          syncPhase(pausedRef.current ? "paused" : "muted");
        }
      } finally {
        turnBusyRef.current = false;
      }
    },
    [cancelSpeech, speakReply, stopRecognition, syncPhase],
  );

  const startListening = useCallback(() => {
    if (
      !mountedRef.current ||
      pausedRef.current ||
      mutedRef.current ||
      turnBusyRef.current
    ) {
      return;
    }
    const w = window as Window & {
      SpeechRecognition?: Engine;
      webkitSpeechRecognition?: Engine;
    };
    const Api = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Api) {
      setError(
        "Live microphone requires Chrome or Edge — tap any prompt below to try Voice Mode.",
      );
      syncPhase("paused");
      return;
    }

    stopRecognition();
    const r = new Api();
    recognitionRef.current = r;
    r.lang = LANG_MAP[langRef.current] || "en-IN";
    r.interimResults = true;
    r.continuous = true;
    pendingTranscriptRef.current = "";
    setHasDraft(false);

    r.onresult = (e) => {
      if (recognitionRef.current !== r) return;
      let full = "";
      let endedFinal = false;
      for (let i = 0; i < e.results.length; i++) {
        full += e.results[i][0].transcript + " ";
        if (i === e.results.length - 1 && e.results[i].isFinal) {
          endedFinal = true;
        }
      }
      const trimmed = full.trim();
      pendingTranscriptRef.current = trimmed;
      setUserCaption(trimmed);
      setHasDraft(Boolean(trimmed));
      if (trimmed) syncPhase("hearing");

      clearSilenceTimer();
      silenceTimerRef.current = window.setTimeout(
        () => {
          if (pendingTranscriptRef.current.trim()) {
            void submitUtterance(pendingTranscriptRef.current);
          }
        },
        endedFinal ? 750 : 1400,
      );
    };

    r.onerror = (e) => {
      if (recognitionRef.current !== r) return;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("Allow microphone access in your browser to talk live.");
        pausedRef.current = true;
        setPaused(true);
        syncPhase("paused");
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        setError("Reconnecting microphone…");
      }
    };

    r.onend = () => {
      if (recognitionRef.current !== r) return;
      recognitionRef.current = null;
      if (pendingTranscriptRef.current.trim() && !turnBusyRef.current) {
        void submitUtterance(pendingTranscriptRef.current);
        return;
      }
      if (
        mountedRef.current &&
        !pausedRef.current &&
        !mutedRef.current &&
        (phaseRef.current === "listening" || phaseRef.current === "hearing") &&
        !turnBusyRef.current
      ) {
        window.setTimeout(() => startListeningRef.current(), 200);
      }
    };

    try {
      setError("");
      syncPhase("listening");
      r.start();
    } catch {
      pausedRef.current = true;
      setPaused(true);
      setError("Tap the orb or Play button to start your microphone.");
      syncPhase("paused");
    }
  }, [stopRecognition, submitUtterance, syncPhase]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Mount once for the entire voice session
  useEffect(() => {
    mountedRef.current = true;
    startCanvasLoop();
    void startMicAudio();
    startListeningRef.current();
    return () => {
      mountedRef.current = false;
      stopRecognition();
      cancelSpeech();
      stopMicAudio();
    };
  }, [cancelSpeech, startCanvasLoop, startMicAudio, stopMicAudio, stopRecognition]);

  function toggleMute() {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      stopRecognition();
      if (phaseRef.current === "listening" || phaseRef.current === "hearing") {
        syncPhase("muted");
      }
    } else if (!paused && phaseRef.current !== "speaking" && phaseRef.current !== "thinking") {
      startListening();
    }
  }

  function togglePause() {
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
    if (next) {
      stopRecognition();
      cancelSpeech();
      syncPhase("paused");
    } else if (!muted) {
      startListening();
    } else {
      syncPhase("muted");
    }
  }

  function handleOrbTap() {
    if (phase === "speaking") {
      cancelSpeech();
      if (!mutedRef.current && !pausedRef.current) startListening();
      return;
    }
    if ((phase === "listening" || phase === "hearing") && pendingTranscriptRef.current.trim()) {
      void submitUtterance(pendingTranscriptRef.current);
      return;
    }
    if (paused) togglePause();
    else if (muted) toggleMute();
  }

  function handleLanguageChange(nextLang: string) {
    langRef.current = nextLang;
    onLangChange?.(nextLang);
    if (
      (phaseRef.current === "listening" || phaseRef.current === "hearing") &&
      !mutedRef.current &&
      !pausedRef.current
    ) {
      startListening();
    }
  }

  const statusTitle =
    phase === "hearing"
      ? "I’m listening…"
      : phase === "listening"
        ? "Listening"
        : phase === "thinking"
          ? "Thinking…"
          : phase === "speaking"
            ? "Arvia is speaking"
            : phase === "muted"
              ? "Mic muted"
              : "Paused";

  const statusHint =
    phase === "hearing"
      ? "Pause when you’re done, or tap Send"
      : phase === "listening"
        ? "Just start talking — hands-free live voice"
        : phase === "thinking"
          ? "Checking live specialists, costs & travel"
          : phase === "speaking"
            ? "Tap the orb anytime to interrupt"
            : "Tap resume to keep talking";

  return createPortal(
    <div
      id="arvia-voice-root"
      className={phase}
      role="dialog"
      aria-modal="true"
      aria-label="Arvia live voice assistant"
    >
      <div className="av-top">
        <div className="av-brand">
          <img src="/mark.svg" alt="Arvia" />
          <span>arvia voice</span>
          <span className="av-live-badge">
            <span className="av-live-dot" />
            {phase === "paused" ? "Paused" : phase === "muted" ? "Muted" : "Live"}
          </span>
        </div>

        <div className="av-meta">
          <span className="av-timer" aria-label="Call duration">
            {formatTime(elapsed)}
          </span>
          <select
            className="av-lang"
            aria-label="Voice language"
            value={lang}
            onChange={(e) => handleLanguageChange(e.target.value)}
          >
            {LANG_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="av-stage">
        <button
          type="button"
          className="av-orb-btn"
          onClick={handleOrbTap}
          aria-label={
            phase === "speaking"
              ? "Interrupt Arvia and speak"
              : "Send speech or resume listening"
          }
        >
          <canvas ref={canvasRef} className="av-canvas" aria-hidden="true" />
          <div className="av-core-badge">
            <img src="/mark.svg" alt="" />
          </div>
        </button>

        <div className="av-status" aria-live="polite">
          <strong>{statusTitle}</strong>
          <small>{statusHint}</small>
        </div>

        <div className="av-subtitles">
          {userCaption && <p className="av-user-chip">“{userCaption}”</p>}
          <p className="av-ai-line">{aiCaption}</p>
          {error && (
            <p className="av-err" role="alert">
              {error}
            </p>
          )}
        </div>

        {history.length === 0 && (
          <div className="av-prompts" aria-label="Quick voice prompts">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void submitUtterance(q)}
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>

      {showDrawer && (
        <aside className="av-drawer" aria-label="Voice transcript">
          <div className="av-drawer-head">
            <span>Transcript</span>
            <button
              type="button"
              onClick={() => setShowDrawer(false)}
              aria-label="Close transcript"
            >
              <X size={16} />
            </button>
          </div>
          <div className="av-drawer-list">
            {history.length === 0 ? (
              <p className="av-empty">Your conversation will appear here.</p>
            ) : (
              history.map((item, idx) => (
                <div key={idx} className={`av-bubble ${item.role}`}>
                  {item.text}
                </div>
              ))
            )}
            <div ref={drawerEndRef} />
          </div>
        </aside>
      )}

      <div className="av-bottom">
        <div className="av-dock">
          <button
            type="button"
            className={muted ? "is-on" : ""}
            onClick={toggleMute}
            aria-label={muted ? "Unmute microphone" : "Mute microphone"}
            title={muted ? "Unmute" : "Mute"}
          >
            {muted ? <MicOff size={20} /> : <Mic size={20} />}
          </button>

          {phase === "speaking" ? (
            <button
              type="button"
              className="av-action-pill"
              onClick={handleOrbTap}
              aria-label="Interrupt Arvia"
            >
              <Hand size={16} />
              Interrupt
            </button>
          ) : hasDraft && (phase === "listening" || phase === "hearing") ? (
            <button
              type="button"
              className="av-action-pill"
              onClick={handleOrbTap}
              aria-label="Send now"
            >
              <ArrowUp size={16} />
              Send
            </button>
          ) : (
            <button
              type="button"
              className={paused ? "is-on" : ""}
              onClick={togglePause}
              aria-label={paused ? "Resume voice chat" : "Pause voice chat"}
              title={paused ? "Resume" : "Pause"}
            >
              {paused ? <Play size={20} /> : <Pause size={20} />}
            </button>
          )}

          <button
            type="button"
            className={showDrawer ? "is-on" : ""}
            onClick={() => setShowDrawer((v) => !v)}
            aria-label="Toggle transcript"
            title="Transcript"
          >
            <MessageSquareText size={20} />
          </button>

          <button
            type="button"
            className="av-end"
            onClick={() => {
              stopRecognition();
              cancelSpeech();
              stopMicAudio();
              onClose();
            }}
            aria-label="End voice chat"
            title="End call"
          >
            <PhoneOff size={21} />
          </button>
        </div>
        <p className="av-foot">
          Live Gemini voice · Synthetic demo data only · Clinician review required
        </p>
      </div>
    </div>,
    document.body,
  );
}
