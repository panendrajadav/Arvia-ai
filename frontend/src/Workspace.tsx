import "./chat.css";
import { Composer } from "./Composer";
import {
  MessageCircle,
  Files,
  Hospital,
  ClipboardList,
  CalendarDays,
  BookOpenCheck,
  Plane,
  Wallet,
  Map,
  Plus,
  PanelLeft,
  Languages,
  ChevronDown,
  ArrowUpRight,
  X,
  Menu,
  HeartPulse,
} from "lucide-react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import { useRef, useState, useEffect, useMemo } from "react";
import { motion } from "motion/react";
import { logo } from "./main";
import { route, pages, money, answer } from "./mock";
import {
  api,
  type WorkspaceData,
  type SelectionPayload,
  type EstimateResponse,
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

function defaultSelection(data: WorkspaceData): SelectionPayload {
  const trip = data.trips[0];
  const doc =
    data.doctors.find((d) => d.id === trip?.doctor) || data.doctors[0] || null;
  const quote =
    data.quotes.find((q) => q.hospital_id === doc?.hospital_id) ||
    data.quotes[0] ||
    null;
  const flight =
    data.flights.find((f) => f.id === trip?.flight) || data.flights[0] || null;
  const room =
    (flight &&
      data.rooms.find((r) =>
        r.availability.some(
          (a) =>
            a.units > 0 &&
            a.available_from <= flight.departure_date &&
            a.available_to >= flight.return_date,
        ),
      )) ||
    data.rooms[0] ||
    null;
  return {
    doctor: doc?.id || null,
    quote: quote?.id || null,
    slot: trip?.slot || null,
    flight: flight?.id || null,
    room: room?.id || null,
    nation: data.visas[0]?.nationality || "United Kingdom",
    checks: [],
  };
}

function quoteTotal(q: WorkspaceData["quotes"][number]) {
  return q.quotation_items.reduce(
    (sum, item) =>
      item.inclusion_status === "included" && item.amount != null
        ? sum + Number(item.amount)
        : sum,
    0,
  );
}

function labelize(key: string) {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function Workspace() {
  const useLocationPath = useLocation().pathname;
  const page = Math.max(
    0,
    pages.findIndex((_, i) => route(i) === useLocationPath),
  );

  const [ws, setWs] = useState<WorkspaceData | null>(null);
  const [wsError, setWsError] = useState("");
  const [sel, setSel] = useState<SelectionPayload>({
    doctor: null,
    quote: null,
    slot: null,
    flight: null,
    room: null,
    nation: "United Kingdom",
    checks: [],
  });
  const [est, setEst] = useState<EstimateResponse | null>(null);
  const [estError, setEstError] = useState("");
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const [report, setReport] = useState<MedicalSummaryRecord | null>(null);
  const [bookedAppt, setBookedAppt] = useState(false);
  const [bookedTravel, setBookedTravel] = useState(false);
  const [visaRequested, setVisaRequested] = useState(false);
  const [handoffSent, setHandoffSent] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState("");

  const [attachedFile, attach] = useState(false);
  const [spec, S] = useState("All specialties"),
    [max, B] = useState(800000),
    [stars, H] = useState("All stays"),
    [currency, U] = useState("INR"),
    [lang, L] = useState("English"),
    [search, query] = useState(""),
    [error, E] = useState(""),
    [file, F] = useState<File>(),
    [loading, G] = useState(false),
    [preview, V] = useState("");

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, M] = useState<ChatMessage[]>([]);
  const [chatError, setChatError] = useState("");
  const [busy, A] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const [collapsed, collapse] = useState(false),
    [session, reset] = useState(0);
  const drawer = useRef<HTMLDialogElement>(null),
    overview = useRef<HTMLDialogElement>(null),
    thread = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Load workspace from Supabase-backed backend
  useEffect(() => {
    let active = true;
    api
      .workspace()
      .then((data) => {
        if (!active) return;
        setWs(data);
        setWsError("");
        const initialSel = defaultSelection(data);
        setSel(initialSel);
        const hospQuotes = data.quotes.slice(0, 2).map((q) => q.id);
        setCompareIds(hospQuotes);
        if (data.reports?.length) setReport(data.reports[0]);
        setBookedAppt(
          data.bookings.some((b) => b.resource_type === "appointment"),
        );
        setBookedTravel(
          data.bookings.some((b) => b.resource_type === "flight"),
        );
        setVisaRequested(data.visa_requests.length > 0);
        setHandoffSent(data.handoffs.length > 0);
      })
      .catch((err) => {
        if (!active) return;
        setWsError(err instanceof Error ? err.message : "Could not load demo data.");
      });
    return () => {
      active = false;
    };
  }, []);

  // Recompute deterministic backend estimate whenever selection changes
  useEffect(() => {
    if (!ws || !sel.doctor || !sel.quote || !sel.slot || !sel.flight || !sel.room) {
      return;
    }
    let active = true;
    api
      .estimate(sel)
      .then((res) => {
        if (!active) return;
        setEst(res);
        setEstError("");
      })
      .catch((err) => {
        if (!active) return;
        setEstError(err instanceof Error ? err.message : "Incompatible selection.");
      });
    return () => {
      active = false;
    };
  }, [ws, sel]);

  useEffect(() => {
    const el = thread.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, page]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    V(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const price = (n: number | null | undefined) =>
    n == null ? "To confirm" : money(Number(n), currency);

  const selectedDoctor = useMemo(
    () => ws?.doctors.find((d) => d.id === sel.doctor) || null,
    [ws, sel.doctor],
  );
  const selectedFlight = useMemo(
    () => ws?.flights.find((f) => f.id === sel.flight) || null,
    [ws, sel.flight],
  );
  const selectedRoom = useMemo(
    () => ws?.rooms.find((r) => r.id === sel.room) || null,
    [ws, sel.room],
  );
  const activeVisa = useMemo(
    () =>
      ws?.visas.find((v) => v.nationality === sel.nation) ||
      ws?.visas[0] ||
      null,
    [ws, sel.nation],
  );

  // Compatible slots & flights for the selected doctor
  const doctorTrips = useMemo(
    () => ws?.trips.filter((t) => t.doctor === sel.doctor) || [],
    [ws, sel.doctor],
  );
  const availableSlotIds = useMemo(
    () => [...new Set(doctorTrips.map((t) => t.slot))],
    [doctorTrips],
  );
  const compatibleFlights = useMemo(() => {
    if (!ws) return [];
    const allowedIds = new Set(
      doctorTrips
        .filter((t) => !sel.slot || t.slot === sel.slot)
        .map((t) => t.flight),
    );
    const list = ws.flights.filter((f) => allowedIds.has(f.id));
    return list.length ? list : ws.flights.slice(0, 6);
  }, [ws, doctorTrips, sel.slot]);

  function selectDoctor(doctorId: string) {
    if (!ws) return;
    if (bookedAppt && !confirm("Change specialist and reset simulated appointment?")) {
      return;
    }
    const doc = ws.doctors.find((d) => d.id === doctorId);
    const quote =
      ws.quotes.find((q) => q.hospital_id === doc?.hospital_id) ||
      ws.quotes[0] ||
      null;
    const trip = ws.trips.find((t) => t.doctor === doctorId) || ws.trips[0];
    setBookedAppt(false);
    setHandoffSent(false);
    setSel((prev) => ({
      ...prev,
      doctor: doctorId,
      quote: quote?.id || prev.quote,
      slot: trip?.slot || prev.slot,
      flight: trip?.flight || prev.flight,
    }));
  }

  function selectSlot(slotId: string) {
    if (!ws) return;
    const trip = doctorTrips.find((t) => t.slot === slotId);
    setBookedAppt(false);
    setHandoffSent(false);
    setSel((prev) => ({
      ...prev,
      slot: slotId,
      flight: trip?.flight || prev.flight,
    }));
  }

  function selectFlight(flightId: string) {
    setBookedTravel(false);
    setHandoffSent(false);
    setSel((prev) => ({ ...prev, flight: flightId }));
  }

  function selectRoom(roomId: string) {
    setBookedTravel(false);
    setHandoffSent(false);
    setSel((prev) => ({ ...prev, room: roomId }));
  }

  async function runAction(action: "appointment" | "visa" | "travel" | "handoff", promptText: string) {
    if (!confirm(promptText)) return;
    setActionBusy(true);
    setActionMsg("");
    try {
      await api.confirm(action, sel);
      if (action === "appointment") setBookedAppt(true);
      if (action === "visa") setVisaRequested(true);
      if (action === "travel") setBookedTravel(true);
      if (action === "handoff") setHandoffSent(true);
      setActionMsg(`Simulated ${action} saved to Supabase.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : "Could not complete action.");
    } finally {
      setActionBusy(false);
    }
  }

  function upload(f?: File) {
    if (!f) {
      F(undefined);
      V("");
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
    G(true);
    setTimeout(() => G(false), 300);
  }

  async function analyzeReport(attached?: File) {
    G(true);
    E("");
    try {
      const saved = await api.analyzeDocument(attached);
      setReport(saved);
      setActionMsg("Synthetic report summary saved to Supabase.");
      // refresh workspace reports list quietly
      if (ws) {
        setWs({ ...ws, reports: [saved, ...ws.reports] });
      }
    } catch (err) {
      E(err instanceof Error ? err.message : "Could not analyze document.");
    } finally {
      G(false);
    }
  }

  async function send(x: string, attached = false) {
    const text = x.trim();
    if (!text || busy) return;
    setChatError("");
    const userMsg: ChatMessage = { role: "user", content: text };
    M((prev) => [...prev, userMsg]);
    A(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (attached && file) {
        await analyzeReport(file);
      }
      const res = await api.chat(
        text,
        conversationId,
        sel.doctor ? sel : null,
        controller.signal,
      );
      setConversationId(res.conversation_id);
      M((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.reply,
          suggested_page: res.suggested_page,
        },
      ]);
      // Refresh saved chats in background
      api.workspace().then((d) => setWs(d)).catch(() => {});
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        M((prev) => prev.slice(0, -1));
      } else {
        setChatError(
          err instanceof Error ? err.message : "Gemini request failed.",
        );
      }
    } finally {
      abortRef.current = null;
      A(false);
    }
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
    M(
      nextMsgs.map((m) =>
        m.role === "assistant" && m.suggested_page == null
          ? { ...m, suggested_page: answer(m.content) }
          : m,
      ),
    );
    reset(session + 1);
    attach(false);
    upload();
    drawer.current?.close();
    navigate("/app");
  }

  const icons = [
    MessageCircle,
    Files,
    Hospital,
    ClipboardList,
    CalendarDays,
    BookOpenCheck,
    Plane,
    Wallet,
    Map,
  ];

  const visaItems = activeVisa?.visa_checklist_items || [];
  const pendingVisaCount = visaItems.filter(
    (item) => !sel.checks.includes(item.id),
  ).length;
  const progress =
    (report ? 1 : 0) +
    sel.checks.length +
    (bookedAppt ? 1 : 0) +
    (bookedTravel ? 1 : 0) +
    (handoffSent ? 1 : 0);

  const summary = (
    <div className="card">
      <h3>
        {est?.hospital || selectedDoctor?.hospitals.name || "Loading…"}{" "}
        {selectedDoctor ? `· ${selectedDoctor.city}` : ""}
      </h3>
      {est ? (
        <>
          {est.doctor} · {est.appointment.slice(0, 10)}{" "}
          {est.appointment.slice(11, 16)} ·{" "}
          {bookedAppt ? "Simulated confirmation" : "Provisional"}
          <p>
            {report
              ? `Report analyzed (${report.summary.potential_specialties.join(", ") || "General"}) · clinician review needed`
              : "Report pending"}
            <br />
            {selectedFlight
              ? `${selectedFlight.origin}→${selectedFlight.destination} ${selectedFlight.departure_date}`
              : "Flight pending"}{" "}
            · {est.hotel} ({est.nights} nights)
            <br />
            {est.pending.length} visa items pending · Check excluded &amp;
            unspecified charges
          </p>
          <strong>{price(est.total)} estimated</strong>
        </>
      ) : (
        <p>{wsError || estError || "Loading synthetic journey from Supabase…"}</p>
      )}
    </div>
  );

  const budget = (
    <label>
      Maximum INR{" "}
      <input type="number" value={max} onChange={(e) => B(+e.target.value)} />
    </label>
  );

  const schedule = (
    <div className="card">
      <label>
        Available consultation slot{" "}
        <select
          aria-label="Consultation slot"
          value={sel.slot || ""}
          onChange={(e) => selectSlot(e.target.value)}
        >
          {availableSlotIds.map((id) => {
            const slotObj = selectedDoctor?.slots.find((s) => s.id === id);
            return (
              <option key={id} value={id}>
                {slotObj
                  ? `${slotObj.starts_at.slice(0, 10)} ${slotObj.starts_at.slice(11, 16)} UTC`
                  : id.slice(0, 8)}
              </option>
            );
          })}
        </select>
      </label>
      <p>
        {selectedDoctor?.name} · {selectedDoctor?.specialty} · Provisional
        14-day recovery window
      </p>
      {est && (
        <p>
          Departure {est.departure} · Follow-up {est.follow_up} · Return{" "}
          {est.provisional_return} · Estimate {price(est.total)}
        </p>
      )}
      <button
        disabled={actionBusy || bookedAppt || !sel.slot}
        onClick={() =>
          runAction(
            "appointment",
            "Confirm simulated appointment and save to Supabase?",
          )
        }
      >
        {bookedAppt ? "Appointment simulated ✓" : "Confirm appointment"}
      </button>
    </div>
  );

  // Pair messages into [user, assistant?] turns for rendering in the existing UI
  const turns: { q: string; a?: ChatMessage }[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "user") {
      const next = messages[i + 1];
      if (next && next.role === "assistant") {
        turns.push({ q: m.content, a: next });
        i++;
      } else {
        turns.push({ q: m.content });
      }
    }
  }

  const specialties = [
    "All specialties",
    ...new Set((ws?.doctors || []).map((d) => d.specialty)),
  ];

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
      <nav aria-label="Workspace">
        {pages.map((x, i) => {
          const Icon = icons[i];
          return (
            <div key={x}>
              {i === 1 && <small>Journey tools</small>}
              <Link
                aria-current={page === i ? "page" : undefined}
                onClick={() => drawer.current?.close()}
                to={route(i)}
              >
                <Icon size={18} />
                {i === 0 ? "Chat with Arvia" : x}
              </Link>
            </div>
          );
        })}
      </nav>
      {(ws?.chats || []).length > 0 && (
        <div className="recent">
          <small>Recent chats</small>
          {(ws?.chats || []).slice(0, 6).map((c) => {
            const first = c.messages.find((m) => m.role === "user")?.content;
            if (!first) return null;
            return (
              <button
                key={c.id}
                onClick={() => switchChat(c.id, c.messages)}
              >
                {first.slice(0, 26)}
              </button>
            );
          })}
        </div>
      )}
      <div className="guest">
        <b>G</b>
        <div>
          Guest traveler<small>Live Supabase demo</small>
        </div>
      </div>
    </>
  );

  return (
    <div className={"app desk " + (collapsed ? "closed" : "")}>
      <aside className="rail">{sidebar}</aside>
      <dialog className="rail" ref={drawer} aria-label="Navigation">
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
        <progress value={progress} max={9} />
        {summary}
        <Link
          className="btn"
          onClick={() => overview.current?.close()}
          to={route(8)}
        >
          View itinerary →
        </Link>
      </dialog>
      <div className="surface">
        <div className="bar">
          <button
            className="mobileOnly"
            aria-label="Open menu"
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
          <strong>{page ? pages[page] : "Arvia AI"}</strong>
          <small>Demo</small>
          <label>
            <Languages size={18} />
            {options(
              ["English", "Hindi", "Spanish", "Arabic", "Telugu"],
              lang,
              L,
              "Dictation language",
            )}
            <ChevronDown size={14} />
          </label>
          <button
            className="journey"
            onClick={() => overview.current?.showModal()}
          >
            <Map size={17} />
            My journey
          </button>
        </div>
        <main className={page ? "service" : "conversation"}>
          <motion.div
            key={page}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {page !== 0 && (
              <>
                <small>Simulated journey · Synthetic Supabase data</small>
                <h2>{pages[page]}</h2>
                {wsError && <p role="alert">{wsError}</p>}
                {actionMsg && <p role="status">{actionMsg}</p>}
              </>
            )}
            {page === 0 && (
              <div className={"chat " + (turns.length ? "talking" : "")}>
                {turns.length ? (
                  <div className="thread" ref={thread}>
                    {turns.map(({ q: x, a }, j) => {
                      const target = a?.suggested_page ?? 2;
                      return (
                        <div key={j}>
                          <div className="question">{x}</div>
                          <div className="response">
                            <img src="/mark.svg" alt="Arvia" />
                            <div style={{ whiteSpace: "pre-wrap" }}>
                              {!a ? (
                                busy && j === turns.length - 1 ? (
                                  "Thinking…"
                                ) : (
                                  chatError || "No response received."
                                )
                              ) : (
                                <>
                                  {a.content}
                                  <Link to={route(target)}>
                                    {pages[target]}
                                    <ArrowUpRight size={16} />
                                  </Link>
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
                      Plan your medical journey to India, from care to travel.
                    </p>
                  </div>
                )}
                {chatError && (
                  <small role="alert" style={{ padding: "0 6px 8px" }}>
                    {chatError}
                  </small>
                )}
                <Composer
                  key={session}
                  lang={lang}
                  file={attachedFile ? file : undefined}
                  upload={(f) => {
                    attach(!!f);
                    upload(f);
                  }}
                  error={error}
                  loading={loading}
                  send={(x, a) => {
                    send(x, a);
                    attach(false);
                  }}
                  busy={busy}
                  stop={stopReply}
                />
                {!turns.length && (
                  <div className="ideas">
                    {[HeartPulse, Files, Wallet, Plane].map((Icon, i) => {
                      const title = [
                        "Find a specialist",
                        "Review a report",
                        "Compare costs",
                        "Plan my travel",
                      ][i];
                      return (
                        <button
                          key={title}
                          onClick={() =>
                            send(
                              [
                                "Find a heart specialist in Hyderabad",
                                "What should I include when uploading my medical report?",
                                "Compare treatment costs and hospital quotations",
                                "Plan my flights and hotel in Hyderabad",
                              ][i],
                            )
                          }
                        >
                          <Icon />
                          <ArrowUpRight size={16} />
                          {title}
                        </button>
                      );
                    })}
                  </div>
                )}
                <small className="note">
                  Live Gemini replies · Synthetic Supabase demo data. Use
                  fictional data only.
                </small>
              </div>
            )}
            {page === 1 && (
              <>
                <div
                  className="card"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    upload(e.dataTransfer.files[0]);
                  }}
                >
                  <label className="drop">
                    <Files /> Drop or choose a sample report
                    <input
                      className="sr-only"
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.txt"
                      onChange={(e) => upload(e.target.files?.[0])}
                    />
                  </label>
                  {error && <p role="alert">{error}</p>}
                  {loading ? (
                    <progress />
                  ) : (
                    preview && (
                      <a href={preview} target="_blank" rel="noreferrer">
                        Preview {file?.name} ↗
                      </a>
                    )
                  )}
                  <p>
                    Summaries are saved to your synthetic session in Supabase
                    and require clinician review.
                  </p>
                  <button
                    disabled={loading}
                    onClick={() => analyzeReport(file)}
                  >
                    {file ? "Analyze uploaded file" : "Analyze sample report"}
                  </button>
                </div>
                {report && (
                  <div className="card">
                    <h3>
                      Summary ·{" "}
                      {report.summary.potential_specialties.join(", ") ||
                        "General Review"}
                    </h3>
                    {report.summary.filename && (
                      <p>
                        <strong>File:</strong> {report.summary.filename}
                      </p>
                    )}
                    {report.summary.conditions.length > 0 && (
                      <p>
                        <strong>Conditions:</strong>{" "}
                        {report.summary.conditions.join(" · ")}
                      </p>
                    )}
                    {report.summary.medications.length > 0 && (
                      <p>
                        <strong>Medications:</strong>{" "}
                        {report.summary.medications.join(" · ")}
                      </p>
                    )}
                    <p>
                      <strong>Missing info:</strong>{" "}
                      {report.summary.missing_information.join(", ")}
                    </p>
                    <small>
                      Clinician review required before any medical decision.
                    </small>
                  </div>
                )}
              </>
            )}
            {page === 2 && (
              <>
                <input
                  placeholder="Hospital or doctor"
                  value={search}
                  onChange={(e) => query(e.target.value)}
                />
                {options(specialties, spec, S, "Specialty")}
                {budget}
                <Link className="btn" to={route(3)}>
                  Compare ({compareIds.length})
                </Link>
                <div className="results">
                  {(ws?.doctors || [])
                    .filter(
                      (d) =>
                        (spec.startsWith("All") || spec === d.specialty) &&
                        (d.hospitals.name + d.name + d.specialty)
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                    )
                    .map((d) => {
                      const q = ws?.quotes.find(
                        (x) => x.hospital_id === d.hospital_id,
                      );
                      const qAmt = q ? quoteTotal(q) : 0;
                      const isSelected = d.id === sel.doctor;
                      const inCompare = q ? compareIds.includes(q.id) : false;
                      return (
                        <div className="card" key={d.id}>
                          <h3>{d.hospitals.name}</h3>
                          {d.city} ·{" "}
                          {Array.isArray(d.hospitals.facilities)
                            ? d.hospitals.facilities.join(" · ")
                            : "ICU & diagnostics"}
                          <p>
                            {d.specialty} · {d.name}
                            <br />
                            Consult {price(d.consultation_fee)} ·{" "}
                            {d.slots.length} open slots
                            <br />
                            {q
                              ? `Included quote items ${price(qAmt)}`
                              : "Quote pending"}
                          </p>
                          <button onClick={() => selectDoctor(d.id)}>
                            {isSelected ? "Selected" : "Select"}
                          </button>
                          {q && (
                            <button
                              className="light"
                              onClick={() =>
                                setCompareIds((prev) =>
                                  prev.includes(q.id)
                                    ? prev.filter((x) => x !== q.id)
                                    : [...prev.slice(-1), q.id],
                                )
                              }
                            >
                              {inCompare ? "Remove" : "Compare"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              </>
            )}
            {page === 3 && (
              <>
                <Link to={route(2)}>Choose up to two hospitals ↗</Link>
                <div className="grid grid-cols-2 gap-2">
                  {(ws?.quotes || [])
                    .filter((q) => compareIds.includes(q.id))
                    .map((q) => {
                      const hosp = ws?.doctors.find(
                        (d) => d.hospital_id === q.hospital_id,
                      )?.hospitals.name;
                      return (
                        <div className="card" key={q.id}>
                          <h3>{hosp || "Synthetic Hospital"}</h3>
                          <strong>{price(quoteTotal(q))} included</strong>
                          <br />
                          <small>{q.quote_version}</small>
                          {q.quotation_items.map((item) => (
                            <div className="row" key={item.category}>
                              {item.label || labelize(item.category)}
                              <b>
                                {item.inclusion_status === "included"
                                  ? `${price(item.amount)} (included)`
                                  : item.inclusion_status === "excluded"
                                    ? "Excluded"
                                    : "Unspecified"}
                              </b>
                            </div>
                          ))}
                          <button
                            onClick={() =>
                              setSel((prev) => ({ ...prev, quote: q.id }))
                            }
                          >
                            {sel.quote === q.id
                              ? "Active quote ✓"
                              : "Use this quote"}
                          </button>
                        </div>
                      );
                    })}
                </div>
                Ask about unspecified and excluded charges before booking.
              </>
            )}
            {page === 4 && (
              <>
                {summary}
                {schedule}
              </>
            )}
            {page === 5 && (
              <>
                {options(
                  (ws?.visas || []).map((v) => v.nationality),
                  sel.nation,
                  (nation) => {
                    setVisaRequested(false);
                    setSel((prev) => ({ ...prev, nation, checks: [] }));
                  },
                  "Nationality",
                )}
                <h3>
                  {pendingVisaCount} pending ·{" "}
                  {activeVisa?.disclaimer || "Synthetic requirements"}
                </h3>
                {visaItems.map((item) => (
                  <label className="card block" key={item.id}>
                    <input
                      type="checkbox"
                      checked={sel.checks.includes(item.id)}
                      onChange={(e) =>
                        setSel((prev) => ({
                          ...prev,
                          checks: e.target.checked
                            ? [...prev.checks, item.id]
                            : prev.checks.filter((id) => id !== item.id),
                        }))
                      }
                    />
                    {item.label}
                  </label>
                ))}
                <button
                  disabled={actionBusy || visaRequested}
                  onClick={() =>
                    runAction(
                      "visa",
                      "Save simulated visa assistance request to Supabase?",
                    )
                  }
                >
                  {visaRequested ? "Request simulated ✓" : "Request visa help"}
                </button>
              </>
            )}
            {page === 6 && (
              <>
                {budget}
                {options(
                  ["All stays", "3 star", "4 star", "5 star"],
                  stars,
                  H,
                  "Room",
                )}
                <details>
                  <summary>Change consultation slot</summary>
                  {schedule}
                </details>
                <h3>
                  London (LHR) → Hyderabad (HYD)
                </h3>
                <div className="results">
                  {compatibleFlights.slice(0, 8).map((f) => {
                    const inr = Number(f.price) * 85;
                    if (inr > max) return null;
                    return (
                      <button
                        key={f.id}
                        onClick={() => selectFlight(f.id)}
                      >
                        {f.origin}→{f.destination} · {f.departure_date} to{" "}
                        {f.return_date} · {price(inr)}{" "}
                        {f.id === sel.flight ? "✓" : ""}
                      </button>
                    );
                  })}
                </div>
                <h3>
                  Available stays{" "}
                  {est ? `· ${est.nights} nights` : "· Hyderabad"}
                </h3>
                <div className="results">
                  {(ws?.rooms || [])
                    .filter(
                      (r) =>
                        stars === "All stays" ||
                        stars.startsWith(String(r.stars)),
                    )
                    .map((r) => {
                      const nights = est?.nights || 15;
                      const totalRoom = Number(r.rate) * nights;
                      if (totalRoom > max) return null;
                      return (
                        <button
                          key={r.id}
                          onClick={() => selectRoom(r.id)}
                        >
                          {r.hotel} · {r.category} ({r.stars}★) · {r.km} km ·{" "}
                          {r.accessible ? "Accessible" : "Standard"} ·{" "}
                          {price(totalRoom)} {r.id === sel.room ? "✓" : ""}
                        </button>
                      );
                    })}
                </div>
                <button
                  disabled={actionBusy || bookedTravel || !sel.flight || !sel.room}
                  onClick={() =>
                    runAction(
                      "travel",
                      "Confirm simulated flight and hotel booking in Supabase?",
                    )
                  }
                >
                  {bookedTravel
                    ? "Travel booking simulated ✓"
                    : "Confirm travel booking"}
                </button>
              </>
            )}
            {page === 7 && (
              <>
                {options(
                  ["INR", "GBP", "USD", "EUR"],
                  currency,
                  U,
                  "Synthetic currency",
                )}
                {est ? (
                  <div className="card">
                    {Object.entries(est.costs).map(([x, n]) => (
                      <div key={x} className="row">
                        {labelize(x)}
                        <strong>{price(n)}</strong>
                      </div>
                    ))}
                    <h3>{price(est.total)} estimated</h3>
                    {est.uk_gbp != null && (
                      <>
                        UK home estimate {price(Number(est.uk_gbp) * 110)} ·
                        Potential savings{" "}
                        {price(Number(est.uk_gbp) * 110 - Number(est.total))}
                      </>
                    )}
                    <p>
                      Unknown, excluded, and unspecified categories are shown as
                      &ldquo;To confirm&rdquo; and are not assumed to be zero.
                    </p>
                  </div>
                ) : (
                  <p>{estError || "Select a compatible care & travel plan."}</p>
                )}
              </>
            )}
            {page === 8 && (
              <>
                {summary}
                {est && (
                  <>
                    <div className="row">
                      Departure (LHR→HYD)<b>{est.departure}</b>
                    </div>
                    <div className="row">
                      Consultation ({est.doctor})
                      <b>{est.appointment.slice(0, 10)}</b>
                    </div>
                    <div className="row">
                      Accommodation ({est.hotel})
                      <b>{est.nights} nights</b>
                    </div>
                    <div className="row">
                      Follow-up<b>{est.follow_up}</b>
                    </div>
                    <div className="row">
                      Provisional return (clinician clearance required)
                      <b>{est.provisional_return}</b>
                    </div>
                  </>
                )}
                {schedule}
                <button
                  disabled={actionBusy || handoffSent || !est}
                  onClick={() =>
                    runAction(
                      "handoff",
                      "Share this simulated summary with a demo coordinator in Supabase?",
                    )
                  }
                >
                  {handoffSent ? "Handoff simulated ✓" : "Request coordinator"}
                </button>
              </>
            )}
            {page > 0 && page < 8 && (
              <Link className="btn" to={route(page + 1)}>
                Next · {pages[page + 1]} →
              </Link>
            )}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
