export const pages = [
  "Conversation",
  "Documents",
  "Hospitals",
  "Quotations",
  "Appointments",
  "Visa",
  "Travel",
  "Costs",
  "Journey",
];
export const route = (i: number) =>
  i ? "/app/" + pages[i].toLowerCase() : "/app";
export const hospitals = [
  "Lotus Grove",
  "Sage Valley",
  "Orchid Park",
  "Marigold",
  "Silver Fern",
  "Iris Point",
].map((name, i) => ({
  name: name + " Hospital",
  city: i % 2 ? "Bengaluru" : "Hyderabad",
  specialty: i > 3 ? "Neurology" : "Cardiology",
  doctor:
    "Dr. " +
    ["Mira Das", "Sam Roy", "Anya Rao", "Vik Sen", "Ria Pal", "Tara Dev"][i],
  consultation_fee: 2000 + i * 500,
  price: 498000 - i * 30000,
}));
export const flights = ["Sky Lotus", "Cloud Nine"],
  hotels = ["Palm • Budget", "Olive • 3 star", "Indigo • 5 star"];
export const initial = {
  hospital: 0,
  compare: [0, 2],
  date: "",
  time: "10:00",
  flight: 0,
  hotel: 1,
  nation: "United Kingdom",
  checks: [] as number[],
  report: false,
  booked: false,
  requested: false,
  sent: false,
};
export type Plan = typeof initial;
export const day = (d: string, n = 0) =>
  new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
export const start = day(new Date().toISOString(), 30);
export const money = (n: number, c = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: c,
    maximumFractionDigits: 0,
  }).format(n / ({ USD: 85, GBP: 110, EUR: 95 }[c] || 1));
export function estimate(p: Plan) {
  const h = hospitals[p.hospital],
    weekend = [6, 0].includes(new Date(p.date).getUTCDay());
  const costs = {
    Treatment: h.price,
    Consultation: h.consultation_fee,
    Flights: 80000 - p.flight * 10000 + (weekend ? 8000 : 0),
    Accommodation: [30000, 60000, 105000][p.hotel],
    Visa: 6000,
    Transport: 4000,
    Coordination: 50000,
  };
  return {
    costs,
    total: Object.values(costs).reduce((a, b) => a + b),
    events: [
      "Departure",
      "Arrival & check-in",
      "Consultation",
      "Treatment",
      "Recovery",
      "Follow-up",
      "Return pending clinician clearance",
    ].map((name, i) => [name, day(p.date, [-2, -1, 0, 1, 5, 13, 14][i])]),
  };
}
export const replies = [
  "Let’s review your plan.",
  "Try the synthetic heart report to see a clinician review summary.",
  "Compare heart specialists at Lotus Grove and Orchid Park in Hyderabad.",
  "Compare package prices and check which extras need clarification.",
  "Choose a provisional consultation time.",
  "Review the sample medical visa checklist.",
  "Choose a flight and a 15-night stay.",
  "Review estimated costs and unknown extras.",
  "Review the itinerary before requesting coordinator support.",
];
export function answer(q: string) {
  return Math.max(
    1,
    [
      /nevermatch/,
      /report|upload|document/i,
      /heart|doctor|hospital/i,
      /quote|package/i,
      /appointment/i,
      /visa/i,
      /travel|flight|hotel/i,
      /cost|budget/i,
      /journey|coordinator/i,
    ].findIndex((r) => r.test(q)),
  );
}
