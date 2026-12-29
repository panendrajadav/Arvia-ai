export type HospitalRef = {
  id: string;
  name: string;
  city: string;
  facilities: string[];
};

export type Slot = {
  id: string;
  starts_at: string;
  status: string;
};

export type Doctor = {
  id: string;
  hospital_id: string;
  name: string;
  specialty: string;
  city: string;
  consultation_fee: number;
  hospitals: HospitalRef;
  slots: Slot[];
};

export type QuotationItem = {
  category: string;
  label?: string;
  amount: number | null;
  inclusion_status: "included" | "excluded" | "unspecified";
  currency: string;
};

export type Quotation = {
  id: string;
  hospital_id: string;
  quote_version: string;
  status: string;
  quotation_items: QuotationItem[];
};

export type Flight = {
  id: string;
  origin: string;
  destination: string;
  departure_date: string;
  return_date: string;
  price: number;
  currency: string;
};

export type RoomAvailability = {
  available_from: string;
  available_to: string;
  units: number;
};

export type Room = {
  id: string;
  hotel: string;
  stars: number;
  km: number;
  category: string;
  accessible: boolean;
  rate: number;
  availability: RoomAvailability[];
};

export type VisaChecklistItem = {
  id: string;
  label: string;
  required?: boolean;
};

export type VisaRequirement = {
  id: string;
  nationality: string;
  visa_type: string;
  disclaimer: string;
  visa_checklist_items: VisaChecklistItem[];
};

export type Ride = {
  id: string;
  mode: string;
  price: number;
  currency: string;
};

export type Trip = {
  slot: string;
  date: string;
  at: string;
  doctor: string;
  flight: string;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  created_at?: string;
  suggested_page?: number;
};

export type SavedChat = {
  id: string;
  created_at?: string;
  messages: ChatMessage[];
};

export type MedicalSummaryRecord = {
  id?: string;
  created_at?: string;
  clinician_review_required: boolean;
  summary: {
    filename?: string;
    conditions: string[];
    medications: string[];
    potential_specialties: string[];
    missing_information: string[];
    uncertainty_notes: string[];
    clinician_review_required?: boolean;
  };
};

export type BookingRecord = {
  id: string;
  resource_type: string;
  resource_id: string;
  status: string;
  confirmed_at: string;
};

export type VisaRequestRecord = {
  id: string;
  status: string;
  readiness: string;
  created_at: string;
};

export type HandoffRecord = {
  id: string;
  status: string;
  approved_at: string;
};

export type WorkspaceData = {
  doctors: Doctor[];
  quotes: Quotation[];
  flights: Flight[];
  rooms: Room[];
  visas: VisaRequirement[];
  rides: Ride[];
  home: { amount: number; currency: string; medical_specialties: { name: string } }[];
  trips: Trip[];
  chats: SavedChat[];
  bookings: BookingRecord[];
  visa_requests: VisaRequestRecord[];
  handoffs: HandoffRecord[];
  reports: MedicalSummaryRecord[];
};

export type SelectionPayload = {
  doctor: string | null;
  quote: string | null;
  slot: string | null;
  flight: string | null;
  room: string | null;
  nation: string;
  checks: string[];
};

export type EstimateResponse = {
  hospital: string;
  doctor: string;
  specialty: string;
  appointment: string;
  departure: string;
  hotel: string;
  room_category: string;
  nights: number;
  follow_up: string;
  provisional_return: string;
  pending: string[];
  costs: Record<string, number | null>;
  total: number;
  uk_gbp: number | null;
};

export type ChatResponse = {
  conversation_id: string;
  reply: string;
  suggested_page: number;
  model: string;
};

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  workspace: () => jsonRequest<WorkspaceData>("/api/v1/demo/workspace"),
  estimate: (selection: SelectionPayload) =>
    jsonRequest<EstimateResponse>("/api/v1/demo/estimate", {
      method: "POST",
      body: JSON.stringify(selection),
    }),
  chat: (message: string, conversation_id: string | null, selection: SelectionPayload | null, signal?: AbortSignal) =>
    jsonRequest<ChatResponse>("/api/v1/demo/chat", {
      method: "POST",
      body: JSON.stringify({ message, conversation_id, selection }),
      signal,
    }),
  analyzeDocument: (file?: File, text?: string) => {
    const form = new FormData();
    if (file) form.append("file", file);
    if (text) form.append("text", text);
    return jsonRequest<MedicalSummaryRecord>("/api/v1/demo/documents/analyze", {
      method: "POST",
      body: form,
    });
  },
  confirm: (action: "appointment" | "visa" | "travel" | "handoff", selection: SelectionPayload) =>
    jsonRequest<{ status: string; action: string }>("/api/v1/demo/confirm", {
      method: "POST",
      body: JSON.stringify({ ...selection, action, confirmed: true }),
    }),
};
