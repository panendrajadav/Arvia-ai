import "./cards.css";
import {
  CheckCircle2,
  Star,
  Plane,
  CalendarDays,
  FileText,
  Sparkles,
  ShieldCheck,
  MapPin,
} from "lucide-react";
import { money } from "./mock";
import type { ChatCards } from "./api";

export function ChatCardsView({
  cards,
  quickReplies,
  currency,
  onSend,
  onSelectDoctor,
  onSelectHotel,
  onSelectFlight,
}: {
  cards?: ChatCards;
  quickReplies?: string[];
  currency: string;
  onSend: (text: string) => void;
  onSelectDoctor?: (docId: string, slotId: string | null, quoteId: string | null) => void;
  onSelectHotel?: (roomId: string, nights: number) => void;
  onSelectFlight?: (flightId: string) => void;
}) {
  const fmt = (n: number | null | undefined) =>
    n == null ? "To confirm" : money(Number(n), currency);

  if (!cards && (!quickReplies || quickReplies.length === 0)) return null;

  return (
    <div className="arvia-cards">
      {/* Confirmations executed in Supabase */}
      {cards?.confirmations?.map((c, idx) => (
        <div className="ac-confirm" key={idx}>
          <CheckCircle2 size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>{c.title}</strong>
            <span>
              {c.detail}
              {c.date ? ` · ${c.date}` : ""} · Status: {c.status}
            </span>
          </div>
        </div>
      ))}

      {/* Uploaded medical report summary */}
      {cards?.report && (
        <div className="ac-card ac-report">
          <div className="ac-card-head">
            <h4>
              <FileText
                size={15}
                style={{ display: "inline", marginRight: 6, verticalAlign: -2 }}
              />
              Report Summary
              {cards.report.filename ? ` · ${cards.report.filename}` : ""}
            </h4>
            <span className="ac-pill estimated">Clinician review required</span>
          </div>
          {cards.report.patient_friendly_summary && (
            <div className="ac-sub">{cards.report.patient_friendly_summary}</div>
          )}
          <div className="ac-meta">
            {cards.report.potential_specialties?.length > 0 && (
              <span>
                <strong>Specialties:</strong>{" "}
                {cards.report.potential_specialties.join(", ")}
              </span>
            )}
            {cards.report.conditions?.length > 0 && (
              <span>
                <strong>Conditions:</strong> {cards.report.conditions.join(", ")}
              </span>
            )}
            {cards.report.medications?.length > 0 && (
              <span>
                <strong>Medications:</strong>{" "}
                {cards.report.medications.join(", ")}
              </span>
            )}
          </div>
          {cards.report.missing_information?.length > 0 && (
            <div className="ac-sub">
              <strong>Missing info:</strong>{" "}
              {cards.report.missing_information.join(", ")}
            </div>
          )}
        </div>
      )}

      {/* Real Supabase Doctor Cards */}
      {cards?.doctors && cards.doctors.length > 0 && (
        <div className="ac-grid">
          {cards.doctors.map((d) => (
            <div
              key={d.id}
              className={`ac-card ${d.recommended ? "is-rec" : ""}`}
            >
              <div className="ac-card-head">
                <div>
                  <h4>{d.name}</h4>
                  <div className="ac-sub">
                    {d.specialty} · {d.hospital}
                  </div>
                </div>
                {d.recommended && (
                  <span className="ac-pill rec">
                    <Sparkles size={10} /> Top pick
                  </span>
                )}
              </div>
              <div className="ac-meta">
                <span>
                  <MapPin
                    size={12}
                    style={{ display: "inline", marginRight: 2, verticalAlign: -2 }}
                  />
                  {d.city}
                </span>
                <span>Consult {fmt(d.consultation_fee)}</span>
                {d.next_slot && (
                  <span>
                    <CalendarDays
                      size={12}
                      style={{ display: "inline", marginRight: 2, verticalAlign: -2 }}
                    />
                    {d.next_slot}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={`ac-btn ${d.recommended ? "" : "soft"}`}
                onClick={() => {
                  onSelectDoctor?.(d.id, d.slot_id, d.quote_id);
                  onSend(
                    `Yes, let's proceed with ${d.name} at ${d.hospital} in ${d.city}. Please book the simulated appointment.`,
                  );
                }}
              >
                Select &amp; Book Appointment
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Real Supabase Visa Checklist Card */}
      {cards?.visa && (
        <div className="ac-card">
          <div className="ac-card-head">
            <h4>
              <ShieldCheck
                size={15}
                style={{ display: "inline", marginRight: 6, verticalAlign: -2 }}
              />
              Medical Visa Checklist · {cards.visa.nationality}
            </h4>
            <span className="ac-pill unspecified">Verify officially</span>
          </div>
          <div className="ac-checklist">
            {cards.visa.items.map((item) => (
              <div key={item.id} className="ac-check-item">
                <CheckCircle2 size={14} color="#7f47cc" />
                <span>{item.label}</span>
              </div>
            ))}
          </div>
          <div className="ac-sub">{cards.visa.disclaimer}</div>
          <button
            type="button"
            className="ac-btn soft"
            onClick={() =>
              onSend(
                `Please open a simulated medical visa assistance request for ${cards.visa?.nationality}.`,
              )
            }
          >
            Request Visa Assistance
          </button>
        </div>
      )}

      {/* Real Supabase Hotel / Stay Cards */}
      {cards?.hotels && cards.hotels.length > 0 && (
        <div className="ac-grid">
          {cards.hotels.map((h) => (
            <div key={h.id} className="ac-card">
              <div className="ac-card-head">
                <div>
                  <h4>{h.hotel}</h4>
                  <div className="ac-sub">
                    {h.category} · {h.km} km from hospital
                  </div>
                </div>
                <span className="ac-pill estimated">
                  <Star size={10} fill="currentColor" /> {h.stars}★
                </span>
              </div>
              <div className="ac-meta">
                <span>{h.accessible ? "Accessible" : "Standard"}</span>
                <span>{fmt(h.nightly_rate)}/night</span>
                <strong>
                  {fmt(h.total_inr)} ({h.nights} nights)
                </strong>
              </div>
              <button
                type="button"
                className="ac-btn soft"
                onClick={() => {
                  onSelectHotel?.(h.id, h.nights);
                  onSend(
                    `I choose ${h.hotel} (${h.category}, ${h.stars}-star) for ${h.nights} nights.`,
                  );
                }}
              >
                Choose Stay
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Real Supabase Flight Cards */}
      {cards?.flights && cards.flights.length > 0 && (
        <div className="ac-grid">
          {cards.flights.map((f) => (
            <div key={f.id} className="ac-card">
              <div className="ac-card-head">
                <h4>
                  <Plane
                    size={14}
                    style={{ display: "inline", marginRight: 5, verticalAlign: -2 }}
                  />
                  {f.origin} → {f.destination}
                </h4>
                <span className="ac-pill estimated">${f.price_usd}</span>
              </div>
              <div className="ac-sub">
                {f.departure_date} to {f.return_date} · Est. {fmt(f.price_inr)}
              </div>
              <button
                type="button"
                className="ac-btn soft"
                onClick={() => {
                  onSelectFlight?.(f.id);
                  onSend(
                    `Book this simulated flight (${f.origin} to ${f.destination}, ${f.departure_date} to ${f.return_date}) and my selected stay.`,
                  );
                }}
              >
                Book Flight &amp; Stay
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Itemized Quotation Table */}
      {cards?.quotation && (
        <div className="ac-table-wrap">
          <div className="ac-table-head">
            <div>
              <h4>Itemized Quotation · {cards.quotation.hospital}</h4>
              <div className="ac-sub">
                {cards.quotation.doctor
                  ? `${cards.quotation.doctor} (${cards.quotation.specialty}) · `
                  : ""}
                {cards.quotation.nights} nights · {cards.quotation.quote_version}
              </div>
            </div>
            <span className="ac-pill included">Synthetic quote</span>
          </div>
          <div className="ac-table-scroll">
            <table className="ac-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Status</th>
                  <th className="num">Cost</th>
                </tr>
              </thead>
              <tbody>
                {cards.quotation.rows.map((row, idx) => (
                  <tr key={idx}>
                    <td>
                      <strong>{row.label}</strong>
                      <div className="ac-sub">{row.notes}</div>
                    </td>
                    <td>
                      <span className={`ac-pill ${row.status}`}>
                        {row.status === "unspecified"
                          ? "To confirm"
                          : row.status}
                      </span>
                    </td>
                    <td className="num">
                      <strong>{fmt(row.amount_inr)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ac-table-foot">
            <div>
              <div className="ac-sub">Estimated Known + Travel Total</div>
              <div className="ac-total">{fmt(cards.quotation.total_inr)}</div>
            </div>
            {cards.quotation.potential_savings_inr != null && (
              <span className="ac-savings">
                Est. savings vs {cards.quotation.home_country}:{" "}
                {fmt(cards.quotation.potential_savings_inr)}
              </span>
            )}
          </div>
          <div className="ac-note">{cards.quotation.note}</div>
        </div>
      )}

      {/* Journey Timeline Card */}
      {cards?.itinerary && (
        <div className="ac-card">
          <h4>
            {cards.itinerary.title} · {cards.itinerary.city}
          </h4>
          <div className="ac-timeline">
            {cards.itinerary.events.map((ev, idx) => (
              <div key={idx} className="ac-step">
                <span className="ac-dot" />
                <div>
                  <strong>{ev.phase}</strong>
                  <small>{ev.day}</small>
                  <div>{ev.detail}</div>
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="ac-btn"
            onClick={() =>
              onSend(
                "Please share my complete journey summary with a coordinator.",
              )
            }
          >
            Request Coordinator Handoff
          </button>
        </div>
      )}

      {/* Contextual quick-reply chips */}
      {quickReplies && quickReplies.length > 0 && (
        <div className="ac-quick">
          {quickReplies.map((q) => (
            <button key={q} type="button" onClick={() => onSend(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
