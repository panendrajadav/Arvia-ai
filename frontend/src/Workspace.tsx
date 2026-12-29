import {Review} from './Review'
import {SignOut,type Account} from './Access'
import "./chat.css";
import { Composer } from "./Composer";
import { VoiceMode } from "./VoiceMode";
import { ChatCardsView } from "./ChatCards";
import {
  Plus,
  PanelLeft,
  Languages,
  ChevronDown,
  ArrowUpRight,
  X,
  Menu,
  HeartPulse,
  Files,
  Wallet,
  Plane,
  Map,
  FileText,
  AudioLines,
} from "lucide-react";
import { useRef, useState, useEffect } from "react";
import { logo } from "./main";
import {
  api,
  type WorkspaceData,
  type SelectionPayload,
  type ChatMessage,
  type MedicalSummaryRecord,
} from "./api";

function options(
  a: string[],
  v: string,
  f: (x: string) => void,
  label: string,
) {
  return (
    <select aria-label={label} value={v} onChange={(e) => f(e.target.value)}>
      {a.map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  );
}

export default function Workspace({account}:{account:Account}) {
  const [ws, setWs] = useState<WorkspaceData | null>(null);
  const [wsError, setWsError] = useState("");
  const [sel, setSel] = useState<SelectionPayload>({
    doctor: null,
    quote: null,
    slot: null,
    flight: null,
    room: null,
    nation: account.country,
    nights: 7,
    checks: [],
  });
  const selRef = useRef(sel);
  useEffect(() => {
    selRef.current = sel;
  }, [sel]);

  const [report, setReport] = useState<MedicalSummaryRecord | null>(null);
  const [attachedFile, attach] = useState(false);
  const [currency, setCurrency] = useState("INR");
  const [lang, L] = useState("English");
  const [error, E] = useState("");
  const [file, F] = useState<File>();
  const [loading, G] = useState(false);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const convIdRef = useRef<string | null>(null);
  useEffect(() => {
    convIdRef.current = conversationId;
  }, [conversationId]);

  const [messages, M] = useState<ChatMessage[]>([]);
  const [chatError, setChatError] = useState("");
  const [busy, A] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [collapsed, collapse] = useState(false);
  const [session, reset] = useState(0);
  const drawer = useRef<HTMLDialogElement>(null);
  const overview = useRef<HTMLDialogElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const hiddenUpload = useRef<HTMLInputElement>(null);

  // Load workspace & saved Supabase history on mount
  useEffect(() => {
    let active = true;
    api
      .workspace()
      .then((data) => {
        if (!active) return;
        setWs(data);
        setWsError("");
        if (data.reports?.length) setReport(data.reports[0]);
      })
      .catch((err) => {
        if (!active) return;
        setWsError(
          err instanceof Error ? err.message : "Could not connect to backend.",
        );
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  function upload(f?: File) {
    if (!f) {
      F(undefined);
      E("");
      G(false);
      return;
    }
    if (
      !["application/pdf", "image/png", "image/jpeg", "text/plain"].includes(
        f.type,
      ) ||
      !f.size ||
      f.size > 20971520
    ) {
      attach(false);
      E("Choose a nonempty PDF, PNG, JPEG or TXT up to 20 MB.");
      return;
    }
    E("");
    F(f);
    attach(true);
    G(true);
    setTimeout(() => G(false), 250);
  }

  async function send(x: string, hasAttachment = false, directFile?: File) {
    const activeFile = directFile || (hasAttachment ? file : undefined);
    const text = x.trim() || (activeFile ? `Please review my uploaded report: ${activeFile.name}` : "");
    if (!text || busy) return;
    setChatError("");

    const userMsg: ChatMessage = {
      role: "user",
      content: text,
      attachment_name: activeFile?.name,
    };
    M((prev) => [...prev, userMsg]);
    A(true);
    if (hasAttachment) {
      attach(false);
      F(undefined);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let reportSummary: MedicalSummaryRecord["summary"] | undefined;
      if (activeFile) {
        const saved = await api.analyzeDocument(activeFile);
        setReport(saved);
        reportSummary = saved.summary;
      }

      const res = await api.chat(
        text,
        convIdRef.current,
        selRef.current,
        controller.signal,
      );
      setConversationId(res.conversation_id);
      if (res.selection) setSel((prev) => prev.slot ? prev : ({ ...prev, nation: res.selection?.nation || prev.nation }));

      const mergedCards = {
        ...(res.cards || {}),
        ...(reportSummary ? { report: reportSummary } : {}),
      };

      M((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.reply,
          cards: Object.keys(mergedCards).length ? mergedCards : undefined,
          quick_replies: res.quick_replies,
        },
      ]);
      api.workspace().then((d) => setWs(d)).catch(() => {});
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        M((prev) => prev.slice(0, -1));
      } else {
        setChatError(
          err instanceof Error ? err.message : "Could not reach Gemini backend.",
        );
      }
    } finally {
      abortRef.current = null;
      A(false);
    }
  }

  async function handleVoiceTurn(text: string): Promise<string> {
    const clean = text.trim();
    M((prev) => [...prev, { role: "user", content: clean }]);
    const res = await api.chat(
      clean,
      convIdRef.current,
      selRef.current,
      undefined,
      true,
    );
    setConversationId(res.conversation_id);
    if (res.selection) setSel((prev) => prev.slot ? prev : ({ ...prev, nation: res.selection?.nation || prev.nation }));
    M((prev) => [
      ...prev,
      {
        role: "assistant",
        content: res.reply,
        cards: res.cards,
        quick_replies: res.quick_replies,
      },
    ]);
    api.workspace().then((d) => setWs(d)).catch(() => {});
    return res.reply;
  }

  function stopReply() {
    abortRef.current?.abort();
    abortRef.current = null;
    A(false);
  }

  function switchChat(convId: string | null = null, nextMsgs: ChatMessage[] = []) {
    stopReply();
    setChatError("");
    setConversationId(convId);
    M(nextMsgs);
    reset((n) => n + 1);
    attach(false);
    upload();
    drawer.current?.close();
  }

  // Pair messages into [user, assistant?] turns
  const turns: { u: ChatMessage; a?: ChatMessage }[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "user") {
      const next = messages[i + 1];
      if (next && next.role === "assistant") {
        turns.push({ u: m, a: next });
        i++;
      } else {
        turns.push({ u: m });
      }
    }
  }

  const bookingCount = ws?.bookings?.length || 0;
  const visaCount = ws?.visa_requests?.length || 0;
  const handoffCount = ws?.handoffs?.length || 0;
  const totalStepsDone =
    (report ? 1 : 0) +
    (sel.doctor ? 1 : 0) +
    (bookingCount > 0 ? 1 : 0) +
    (visaCount > 0 ? 1 : 0) +
    (handoffCount > 0 ? 1 : 0);

  const sidebar = (
    <>
      <div className="brand">
        {logo}
        <button
          className="desktopOnly"
          aria-label="Collapse sidebar"
          onClick={() => collapse(true)}
        >
          <PanelLeft size={19} />
        </button>
        <button
          className="mobileOnly"
          aria-label="Close menu"
          onClick={() => drawer.current?.close()}
        >
          <X />
        </button>
      </div>
      <button className="newchat" onClick={() => switchChat()}>
        <Plus size={19} />
        New chat
      </button>
      <div className="recent" style={{ marginTop: 14, flex: 1, overflowY: "auto" }}>
        <small>Recent chats</small>
        {(ws?.chats || []).length === 0 ? (
          <p style={{ fontSize: 13, color: "#7f6f8a", padding: "0 13px", margin: 0 }}>
            Start a conversation to plan your care &amp; travel in India.
          </p>
        ) : (
          (ws?.chats || []).slice(0, 12).map((c) => {
            const first = c.messages.find((m) => m.role === "user")?.content;
            if (!first) return null;
            return (
              <button
                key={c.id}
                onClick={() => switchChat(c.id, c.messages)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  background: c.id === conversationId ? "#e6d6f7" : undefined,
                }}
              >
                {first.slice(0, 30)}
              </button>
            );
          })
        )}
      </div>
      <div className="guest">
        <b>{account.name[0]}</b>
        <div>
          {account.name}
          <SignOut/>
        </div>
      </div>
    </>
  );

  return (
    <div className={"app desk " + (collapsed ? "closed" : "")}>
      <aside className="rail">{sidebar}</aside>
      <dialog className="rail" ref={drawer} aria-label="Chat history">
        {sidebar}
      </dialog>
      <dialog className="overview" ref={overview} aria-label="Journey summary">
        <button
          aria-label="Close summary"
          onClick={() => overview.current?.close()}
        >
          <X />
        </button>
        <h3>Your journey</h3>
        {ws&&<Review account={account} data={ws} s={sel} update={setSel} refresh={async()=>setWs(await api.workspace())}/>}

        <progress value={totalStepsDone} max={5} />
        <div className="card">
          <div className="row">
            Medical report
            <b>{report ? "Analyzed ✓" : "Pending"}</b>
          </div>
          <div className="row">
            Origin country
            <b>{sel.nation || "Not provided yet"}</b>
          </div>
          <div className="row">
            Planned stay
            <b>{sel.nights || 7} nights</b>
          </div>
          <div className="row">
            Simulated bookings
            <b>{bookingCount}</b>
          </div>
          <div className="row">
            Visa requests
            <b>{visaCount}</b>
          </div>
          <div className="row">
            Coordinator handoffs
            <b>{handoffCount}</b>
          </div>
        </div>
        <button
          className="btn"
          style={{ width: "100%", marginTop: 10 }}
          onClick={() => {
            overview.current?.close();
            void send("Show me my complete itemized quotation and journey itinerary.");
          }}
        >
          Show full quotation in chat
        </button>
      </dialog>

      <input
        ref={hiddenUpload}
        hidden
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.txt"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) {
            void send(`Please analyze my uploaded medical report: ${picked.name}`, true, picked);
          }
          e.target.value = "";
        }}
      />

      <div className="surface">
        <div className="bar">
          <button
            className="mobileOnly"
            aria-label="Open chat history"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu size={21} />
          </button>
          {collapsed && (
            <button
              className="desktopOnly"
              aria-label="Open sidebar"
              onClick={() => collapse(false)}
            >
              <PanelLeft />
            </button>
          )}
          <strong>Arvia AI</strong>
          <small>Live DB</small>

          <label style={{ marginLeft: "auto" }}>
            {options(["INR", "GBP", "USD", "EUR"], currency, setCurrency, "Display currency")}
            <ChevronDown size={14} />
          </label>

          <label style={{ marginLeft: 8 }}>
            <Languages size={17} />
            {options(
              ["English", "Hindi", "Spanish", "Arabic", "Telugu"],
              lang,
              L,
              "Language",
            )}
            <ChevronDown size={14} />
          </label>

          <button
            className="journey"
            onClick={() => setVoiceOpen(true)}
            title="Open live voice assistant"
          >
            <AudioLines size={17} />
            Voice
          </button>

          <button
            className="journey"
            onClick={() => overview.current?.showModal()}
          >
            <Map size={17} />
            My journey{totalStepsDone > 0 ? ` (${totalStepsDone}/5)` : ""}
          </button>
        </div>

        <main className="conversation">
          <div className={"chat " + (turns.length ? "talking" : "")}>
            {turns.length ? (
              <div className="thread" ref={thread}>
                {turns.map(({ u, a }, j) => {
                  const isLast = j === turns.length - 1;
                  return (
                    <div key={j}>
                      <div className="question">
                        {u.attachment_name && (
                          <div className="ac-attachment-chip">
                            <FileText size={13} />
                            {u.attachment_name}
                          </div>
                        )}
                        <div>{u.content}</div>
                      </div>
                      <div className="response">
                        <img src="/mark.svg" alt="Arvia" />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          {!a ? (
                            busy && isLast ? (
                              <span style={{ color: "#776385" }}>
                                Thinking…
                              </span>
                            ) : (
                              chatError || "No response received."
                            )
                          ) : (
                            <>
                              <div style={{ whiteSpace: "pre-wrap" }}>
                                {a.content}
                              </div>
                              <ChatCardsView
                                cards={a.cards}
                                quickReplies={isLast ? a.quick_replies : undefined}
                                currency={currency}
                                onSend={(text) => text==="review-journey"?overview.current?.showModal():void send(text)}
                                onSelectDoctor={(docId, _slotId, quoteId) =>
                                  setSel((prev) => ({
                                    ...prev,
                                    doctor: docId,
                                    slot: null,flight:null,room:null,
                                    quote: quoteId || prev.quote,
                                  }))
                                }
                                onSelectHotel={(roomId, nights) =>
                                  setSel((prev) => ({
                                    ...prev,
                                    room: roomId,
                                    nights,
                                  }))
                                }
                                onSelectFlight={(flightId) =>
                                  setSel((prev) => ({
                                    ...prev,
                                    flight: flightId,
                                  }))
                                }
                              />
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="welcome">
                <div className="spark">
                  <img alt="Arvia" src="/mark.svg" />
                </div>
                <h1>How can I help you today?</h1>
                <p>
                  Share your health need or upload a report — I’ll guide you
                  from specialist to visa, stay, travel, and full quotation.
                </p>
              </div>
            )}

            {(wsError || chatError) && (
              <small role="alert" style={{ padding: "0 6px 8px", color: "#b42334" }}>
                {chatError || wsError}
              </small>
            )}

            <Composer
              key={session}
              lang={lang}
              file={attachedFile ? file : undefined}
              upload={(f) => {
                upload(f);
              }}
              error={error}
              loading={loading}
              send={(x, a) => {
                void send(x, a);
              }}
              busy={busy}
              stop={stopReply}
              onVoiceChat={() => setVoiceOpen(true)}
            />

            {!turns.length && (
              <div className="ideas">
                {[
                  {
                    Icon: HeartPulse,
                    title: "Find a specialist",
                    prompt:
                      "Hi, I have a tumor in my heart. Can you suggest good heart specialists in India?",
                  },
                  {
                    Icon: Files,
                    title: "Upload a report",
                    action: () => hiddenUpload.current?.click(),
                  },
                  {
                    Icon: Plane,
                    title: "Plan from UK",
                    prompt:
                      "I'm traveling from the UK to Hyderabad for 7 days. Do I need a medical visa and what stays do you have?",
                  },
                  {
                    Icon: Wallet,
                    title: "Get full quotation",
                    prompt:
                      "Show me the complete itemized quotation and journey timeline including what's included and excluded.",
                  },
                ].map(({ Icon, title, prompt, action }) => (
                  <button
                    key={title}
                    onClick={() => {
                      if (action) action();
                      else if (prompt) void send(prompt);
                    }}
                  >
                    <Icon />
                    <ArrowUpRight size={16} />
                    {title}
                  </button>
                ))}
              </div>
            )}
            <small className="note">
              Live Gemini concierge · Supabase synthetic database · Upload PDF,
              PNG, JPEG or TXT reports
            </small>
          </div>
        </main>
      </div>

      {voiceOpen && (
        <VoiceMode
          lang={lang}
          onLangChange={L}
          onClose={() => setVoiceOpen(false)}
          onTurn={handleVoiceTurn}
        />
      )}
    </div>
  );
}
