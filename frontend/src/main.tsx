import "@fontsource-variable/dm-sans";
import "./style.css";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  useLocation,
} from "react-router-dom";
import { motion, MotionConfig } from "motion/react";
import { useState, useLayoutEffect } from "react";
import {
  ArrowUpRight,
  ArrowDown,
  Plane,
  HeartPulse,
  CalendarDays,
  Hotel,
  Menu,
  Globe2,
  Files,
  Stethoscope,
  ClipboardList,
  Headphones,
} from "lucide-react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { initial, estimate, money, start, day } from "./mock";
import Access from "./Access";
gsap.registerPlugin(ScrollTrigger);
export const logo = (
  <Link className="logo" to="/">
    <Mark />
  </Link>
);
function Mark() {
  return (
    <>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <rect width="64" height="64" rx="23" fill="#30002b" />
        <path
          d="M14 48 Q32 -19 50 48"
          fill="none"
          stroke="#ddc1fa"
          strokeWidth="6.5"
          strokeLinecap="round"
          pathLength="1"
        />
        <circle cx="32" cy="39" r="5.4" fill="#95efba" />
      </svg>
      <span>
        arvia <small>ai</small>
      </span>
    </>
  );
}
const cta = (
  <Link className="btn" to="/app">
    Start your journey <ArrowUpRight size={19} />
  </Link>
);
const nav = ["How it works", "Our services", "Why Arvia", "FAQs"];
const services = [
  "Medical reports",
  "Hospital discovery",
  "Quote comparison",
  "Appointments",
  "Medical visas",
  "Flights & hotels",
  "Itinerary changes",
  "Human support",
];
const faq = [
  "How does Arvia AI work?",
  "Can I upload medical reports?",
  "Can I compare hospitals?",
  "How are costs estimated?",
  "Can you help with visas and flights?",
  "What if my appointment changes?",
  "Can I speak to a coordinator?",
  "Does Arvia diagnose conditions?",
];
const answers = [
  "Start in chat and follow the suggested planning steps.",
  "Use synthetic samples only. Files stay in this browser session.",
  "Select two hospitals to compare package details.",
  "We add sample package, travel and coordination charges. Extras may apply.",
  "Explore a sample checklist and round-trip options.",
  "Preview shifted dates and fares before confirming.",
  "The journey page simulates a handoff request.",
  "No. Clinicians make all medical decisions.",
];
function Home() {
  const [open, O] = useState(false),
    [date, D] = useState(start),
    [hotel, H] = useState(1);
  const { events, costs, total } = estimate({ ...initial, date, hotel });
  useLayoutEffect(() => {
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion:no-preference)", () => {
      const target = document
        .querySelector("header .logo")!
        .getBoundingClientRect();
      const intro = document
        .querySelector(".intro .logo")!
        .getBoundingClientRect();
      gsap
        .timeline()
        .from(".intro path", { strokeDashoffset: 1, duration: 0.55 })
        .from(
          ".intro circle",
          {
            scale: 0,
            transformOrigin: "center",
            ease: "back.out",
            duration: 0.25,
          },
          0.43,
        )
        .from(".intro span", { opacity: 0, x: -14, duration: 0.36 }, 0.5)
        .to(
          ".intro .logo",
          {
            x: target.left - intro.left,
            y: target.top - intro.top,
            scale: target.width / intro.width,
            transformOrigin: "0 0",
            ease: "power3.inOut",
            duration: 0.7,
          },
          1,
        )
        .to(".intro", { backgroundColor: "transparent", duration: 0.5 }, 1.1)
        .set(".intro", { display: "none" }, 1.7);
      gsap.from("header", { opacity: 0, delay: 1.6, duration: 0.15 });
      gsap.from("h1 span", {
        delay: 1.23,
        yPercent: 110,
        stagger: 0.12,
        duration: 0.85,
        ease: "power4.out",
      });
      gsap.from(".consultation,.tag", {
        delay: 1.25,
        opacity: 0,
        y: 40,
        stagger: 0.12,
        duration: 0.8,
      });
      gsap.to(".bloom", {
        rotation: 50,
        scrollTrigger: { trigger: ".hero", start: "top top", scrub: true },
      });
      gsap.from(".dark h2", {
        scrollTrigger: {
          trigger: ".dark",
          start: "top bottom",
          end: "top 40%",
          scrub: true,
        },
        scale: 0.85,
        transformOrigin: "left",
      });
      gsap.utils
        .toArray<HTMLElement>("#s0 .card")
        .forEach((el) =>
          gsap.fromTo(
            el,
            { xPercent: -6, backgroundColor: "#fff" },
            {
              xPercent: 0,
              backgroundColor: "#ddc9f5",
              scrollTrigger: {
                trigger: el,
                start: "top 85%",
                end: "top 45%",
                scrub: true,
              },
            },
          ),
        );
      for (const section of document.querySelectorAll("section,footer"))
        gsap.from(section.querySelectorAll("h2,.card"), {
          scrollTrigger: { trigger: section, start: "top 85%" },
          opacity: 0,
          y: 48,
          stagger: 0.08,
          duration: 0.7,
        });
    });
    return () => mm.revert();
  }, []);
  const links = nav.map((x, i) => (
    <a key={x} href={"#s" + i} onClick={() => O(false)}>
      {x}
    </a>
  ));
  return (
    <>
      <div className="intro" aria-hidden="true">
        <div className="logo">
          <Mark />
        </div>
      </div>
      <header>
        {logo}
        <nav className={open ? "open" : ""}>{links}</nav>
        {cta}
        <button className="menu" aria-label="Menu" onClick={() => O(!open)}>
          <Menu />
        </button>
      </header>
      <div className="hero">
        <article>
          <b className="flex items-center gap-2">
            <Globe2 size={18} /> AI medical travel concierge
          </b>
          <h1>
            {["Better care.", "Beyond", "borders."].map((t) => (
              <div key={t}>
                <span>{t}</span>
              </div>
            ))}
          </h1>
          <p>
            Find the right specialist, compare treatment costs and plan your
            entire trip to India in one conversation.
          </p>
          <div className="flex flex-wrap gap-3">
            {cta}
            <a className="btn light" href="#s0">
              How it works <ArrowDown size={18} />
            </a>
          </div>
        </article>
        <div className="portrait">
          <svg aria-hidden="true" className="bloom" viewBox="0 0 600 600">
            {Array.from({ length: 10 }, (_, i) => (
              <ellipse
                key={i * 36}
                cx="300"
                cy="158"
                rx="65"
                ry="142"
                transform={"rotate(" + i * 36 + " 300 300)"}
                fill="none"
                stroke="white"
                strokeWidth="33"
              />
            ))}
          </svg>
          <svg className="consultation" viewBox="-185 0 1690 1280" preserveAspectRatio="xMidYMax meet" role="img" aria-label="Animated doctor and patient reviewing a tablet together">
            <defs>
              <image id="pair" href="/care-wide.webp" x="-325" width="1920" height="1280" />
              <clipPath id="patient"><path d="M-325 0H575V475L540 513L530 560L555 620L420 689L207 649L-325 572Z"/></clipPath>
              <clipPath id="physician"><path d="M650 0H1254V450L1080 423L1018 437L965 517L821 544L755 519L741 413L650 400Z"/></clipPath>
              <clipPath id="body"><path d="M-325 583L210 631L420 670L480 645L530 550L540 513L575 475V0H650V400L746 418L763 506L821 527L965 497L1018 432L1080 423L1595 450V1280H-325Z"/></clipPath>
              <linearGradient id="lid" x2="0" y2="1"><stop stopColor="#ad5b36"/><stop offset="1" stopColor="#edaa79"/></linearGradient>
            </defs>
            <use href="#pair" clipPath="url(#body)"/>
            <g className="patient" clipPath="url(#patient)">
              <use href="#pair"/>
              <g className="blink" transform="translate(16 23)">
                <path d="M329 440Q362 339 404 420Q371 437 329 440M437 401Q431 328 465 349Q478 359 488 384Z"/>
                <path d="M332 434Q372 429 399 419M440 397L484 383"/>
              </g>
            </g>
            <g className="physician" clipPath="url(#physician)">
              <use href="#pair"/>
              <g className="blink" transform="translate(22 21)">
                <path d="M762 266Q820 254 830 324Q757 320 762 266M870 345Q890 282 972 359Q922 393 870 345"/>
                <path d="M770 293Q793 319 826 317M877 343Q915 384 964 358"/>
              </g>
            </g>
            <circle className="tap" cx="786" cy="976" r="28" fill="none" stroke="#96e7c3" strokeWidth="6"/>
          </svg>
          {[HeartPulse, Plane, CalendarDays, Hotel].map((Icon, i) => (
            <Link
              key={services[i]}
              to={
                [
                  "/app/hospitals",
                  "/app/travel",
                  "/app/appointments",
                  "/app/travel",
                ][i]
              }
              className={"tag t" + i}
            >
              <Icon />
              {["Specialists", "Flights", "Appointments", "Hotels"][i]}
            </Link>
          ))}
        </div>
      </div>
      <section className="dark">
        <h2>Getting treatment abroad shouldn’t feel overwhelming.</h2>
        <p>
          Which specialist fits your budget? Does the quote cover recovery? Can
          your visa, flights and hotel line up with your appointment?
        </p>
      </section>
      <section className="split">
        <h2>
          One conversation.
          <br />
          Your entire medical journey.
        </h2>
        <div className="card">
          <small>Arvia AI · Scripted preview</small>
          <p className="bubble">
            I’m in London. Can I find heart care under ₹8 lakh?
          </p>
          <p>
            Compare Lotus Grove and Orchid Park in Hyderabad. Then we can check
            room charges and flights from London.
          </p>
          {cta}
        </div>
      </section>
      <section id="s1" className="mint">
        <h2>Care meets travel.</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            Files,
            Stethoscope,
            ClipboardList,
            CalendarDays,
            Globe2,
            Plane,
            Hotel,
            Headphones,
          ].map((Icon, i) => (
            <Link
              className="card"
              key={services[i]}
              to={
                "/app/" +
                [
                  "documents",
                  "hospitals",
                  "quotations",
                  "appointments",
                  "visa",
                  "travel",
                  "journey",
                  "journey",
                ][i]
              }
            >
              <Icon size={44} />
              <h3>{services[i]}</h3>Explore ↗
            </Link>
          ))}
        </div>
      </section>
      <section id="s0" className="split">
        <h2 className="sticky top-12 self-start">How it works</h2>
        <div>
          {[
            "Tell us about your needs",
            "Upload a sample report",
            "Explore hospitals and doctors",
            "Compare quotations",
            "Plan flights and accommodation",
            "Review your journey",
            "Connect with a coordinator",
          ].map((x, i) => (
            <h3 className="card" key={x}>
              0{i + 1}　{x}
            </h3>
          ))}
        </div>
      </section>
      <section className="split lilac">
        <div>
          <h2>Know what your journey could cost.</h2>
          <select
            aria-label="Accommodation"
            value={hotel}
            onChange={(e) => H(+e.target.value)}
          >
            {["Budget", "Three star", "Five star"].map((x, i) => (
              <option key={x} value={i}>
                {x}
              </option>
            ))}
          </select>
          <p>
            Illustrative figures only. Additional medical expenses may apply.
            Savings aren’t guaranteed.
          </p>
        </div>
        <div className="card">
          {Object.entries(costs).map(([x, v]) => (
            <div key={x} className="row">
              {x}
              <b>{money(v)}</b>
            </div>
          ))}
          <h3>India trip {money(total)}</h3>
          <progress max={2000000} value={total} />
          Home treatment ₹20,00,000
          <motion.h3
            key={total}
            initial={{ y: 10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
          >
            Potential savings {money(2000000 - total)}
          </motion.h3>
        </div>
      </section>
      <section className="split">
        <div>
          <h2>One date changes. What moves?</h2>
          <button onClick={() => D(date === start ? day(start, 5) : start)}>
            {date === start ? "Move appointment by five days" : "Reset dates"}
          </button>
          <p>
            Review flights, hotel and visa validity. Weekend consultations add
            ₹8,000 to sample fares.
          </p>
        </div>
        <div>
          {events.map(([x, v]) => (
            <motion.div
              initial={{ x: 20 }}
              animate={{ x: 0 }}
              className="row"
              key={v + x}
            >
              {x}
              <b>{v}</b>
            </motion.div>
          ))}
          <h3>Estimate {money(total)}</h3>
        </div>
      </section>
      <section id="s2" className="mint">
        <h2>
          Intelligent assistance.
          <br />
          Human care.
        </h2>
        <p>
          Clinicians make medical decisions. You approve changes. A coordinator
          can help resolve open questions. Use synthetic records only in this
          demo.
        </p>
      </section>
      <section id="s3">
        <h2>Frequently asked questions</h2>
        {faq.map((x, i) => (
          <details key={x}>
            <summary>{x}</summary>
            <motion.p initial={{ opacity: 0 }} whileInView={{ opacity: 1 }}>
              {answers[i]}
            </motion.p>
          </details>
        ))}
      </section>
      <footer className="dark">
        <div className="orbit">
          <img src="/care-wide.webp" alt="" />
        </div>
        <h2>Your journey to better care starts here.</h2>
        {cta}
        <div className="card flex flex-wrap items-center gap-5">
          {logo}
          {links}
          <Link to="/app/journey">Coordinator</Link>
          <small>
            Synthetic prototype · No real bookings or medical advice
          </small>
        </div>
      </footer>
    </>
  );
}
function Site() {
  const path = useLocation().pathname;
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [path]);
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/app/*" element={<Access />} /><Route path="/signup" element={<Access signup/>}/><Route path="/login" element={<Access/>}/><Route path="/admin" element={<Access/>}/>
    </Routes>
  );
}
createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <BrowserRouter>
      <Site />
    </BrowserRouter>
  </MotionConfig>,
);
