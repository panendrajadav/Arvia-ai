import { useEffect, useRef, useState } from "react";
import { ArrowUp, AudioLines, Mic, Paperclip, Square, X, FileText } from "lucide-react";
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: (event: {
    results: ArrayLike<{ 0: { transcript: string } }>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};
type Engine = new () => Recognition;
export function Composer({
  lang,
  busy,
  stop,
  send,
  file,
  upload,
  loading,
  error,
  onVoiceChat,
}: {
  lang: string;
  busy: boolean;
  stop: () => void;
  send: (text: string, attached: boolean) => void;
  file?: File;
  upload: (f?: File) => void;
  loading: boolean;
  error: string;
  onVoiceChat?: () => void;
}) {
  const [text, setText] = useState(""),
    [listening, setListening] = useState(false),
    [notice, setNotice] = useState("");
  const mic = useRef<Recognition | null>(null),
    picker = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      const r = mic.current;
      mic.current = null;
      r?.abort();
    },
    [],
  );
  function dictate() {
    if (mic.current) {
      mic.current.stop();
      return;
    }
    const w = window as Window & {
      SpeechRecognition?: Engine;
      webkitSpeechRecognition?: Engine;
    };
    const Api = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Api) {
      setNotice(
        "Voice input is unavailable in this browser. Try Chrome or type your message.",
      );
      return;
    }
    try {
      const r = new Api();
      mic.current = r;
      r.lang =
        (
          {
            Hindi: "hi-IN",
            Spanish: "es-ES",
            Arabic: "ar-SA",
            Telugu: "te-IN",
          } as Record<string, string>
        )[lang] || "en-IN";
      r.interimResults = true;
      r.continuous = true;
      r.onresult = (e) => {
        if (mic.current === r)
          setText(
            [
              text.trim(),
              ...Array.from(e.results, (x) => x[0].transcript.trim()),
            ]
              .filter(Boolean)
              .join(" "),
          );
      };
      r.onend = () => {
        if (mic.current === r) {
          mic.current = null;
          setListening(false);
        }
      };
      r.onerror = (e) => {
        if (mic.current !== r) return;
        setNotice(
          e.error === "not-allowed"
            ? "Allow microphone access in your browser to dictate."
            : "Could not hear you. Check your microphone and connection, then try again.",
        );
        r.onend();
      };
      setNotice("");
      r.start();
      setListening(true);
    } catch {
      mic.current = null;
      setListening(false);
      setNotice("Microphone unavailable. Try again or type your message.");
    }
  }
  return (
    <form
      className="compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (listening || busy || loading || (!text.trim() && !file)) return;
        send(text.trim() || "Review my sample report", !!file);
        setText("");
        setNotice("");
      }}
    >
      {file && (
        <div className="attached">
          <FileText size={18} />
          {loading ? "Preparing…" : file.name}
          <button
            type="button"
            aria-label="Remove attachment"
            onClick={() => upload()}
          >
            <X size={16} />
          </button>
        </div>
      )}
      <textarea
        aria-label="Message Arvia"
        placeholder="Ask Arvia about treatment, costs or travel…"
        rows={2}
        value={text}
        readOnly={listening}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {(notice || error) && <small role="alert">{notice || error}</small>}
      <div className="tools">
        <input
          hidden
          ref={picker}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.txt"
          onChange={(e) => {
            if (e.target.files?.length) upload(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          title="Attach sample report"
          aria-label="Attach sample report"
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={21} />
        </button>
        <small role="status">
          {listening ? "Listening… Tap to finish" : ""}
        </small>
        <button
          type="button"
          className={listening ? "recording" : ""}
          aria-pressed={listening}
          title="Browser voice input · use fictional details only"
          aria-label={listening ? "Finish dictation" : "Dictate message"}
          onClick={dictate}
        >
          {listening ? (
            <Square size={16} fill="currentColor" />
          ) : (
            <Mic size={21} />
          )}
        </button>
        {onVoiceChat && !busy && !text.trim() && !file && (
          <button
            type="button"
            className="submit"
            title="Start real-time voice chat"
            aria-label="Start real-time voice chat"
            onClick={onVoiceChat}
          >
            <AudioLines size={20} />
          </button>
        )}
        {busy ? (
          <button
            type="button"
            className="submit"
            aria-label="Stop response"
            onClick={stop}
          >
            <Square size={16} fill="currentColor" />
          </button>
        ) : (
          !(onVoiceChat && !text.trim() && !file) && (
            <button
              className="submit"
              disabled={listening || loading || (!file && !text.trim())}
              aria-label="Send message"
            >
              <ArrowUp />
            </button>
          )
        )}
      </div>
    </form>
  );
}
