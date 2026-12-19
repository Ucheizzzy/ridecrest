/* =========================================================
   RideCrest Mobility | booking app
   ========================================================= */
(function () {
  "use strict";

  // Bookings go to our own Vercel serverless function, never directly to n8n.
  // The n8n URL and secret live in Vercel environment variables (see api/book.js).
  const API_URL = "/api/book";
  const REQUEST_TIMEOUT_MS = 70000;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // ---------- Page basics ----------
  $("#year").textContent = new Date().getFullYear();

  // Mobile nav
  const navToggle = $("#navToggle");
  const navLinks = $("#navLinks");
  navToggle.addEventListener("click", () => {
    const open = navLinks.classList.toggle("open");
    navToggle.setAttribute("aria-expanded", String(open));
  });
  $$("a", navLinks).forEach(a => a.addEventListener("click", () => {
    navLinks.classList.remove("open");
    navToggle.setAttribute("aria-expanded", "false");
  }));

  // "Book this" buttons on service cards pre-select the service
  $$("[data-pick-service]").forEach(btn => btn.addEventListener("click", () => {
    $("#service_type").value = btn.dataset.pickService;
    clearError($("#service_type"));
    $("#book").scrollIntoView({ behavior: "smooth" });
    setTimeout(() => $("#full_name").focus({ preventScroll: true }), 600);
  }));

  // Date cannot be in the past
  const today = toLocalISODate(new Date());
  $("#trip_date").min = today;

  // ---------- Elements ----------
  const form = $("#bookingForm");
  const submitBtn = $("#submitBtn");
  const formAlert = $("#formAlert");
  const views = {
    form: form,
    loading: $("#stateLoading"),
    result: $("#stateResult"),
    error: $("#stateError")
  };
  let lastPayload = null;
  let progressTimer = null;

  function show(view) {
    Object.entries(views).forEach(([name, el]) => { el.hidden = name !== view; });
    if (view !== "form") $(".book-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------- Validation ----------
  const PHONE_RE = /^(?:0[789][01]\d{8}|\+?234[789][01]\d{8})$/;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const rules = {
    full_name: v => v.trim().length >= 3 || "Please enter your full name.",
    phone: v => PHONE_RE.test(v.replace(/[\s-]/g, "")) || "Enter a valid Nigerian number, e.g. 08061002797.",
    email: v => EMAIL_RE.test(v.trim()) || "Enter a valid email address.",
    service_type: v => !!v || "Choose a service.",
    pickup_location: v => v.trim().length >= 3 || "Enter a pickup location.",
    destination: v => v.trim().length >= 3 || "Enter a destination.",
    trip_date: v => (!!v && v >= today) || "Choose today or a future date.",
    trip_time: (v, data) => {
      if (!v) return "Choose a pickup time.";
      if (data.trip_date === today) {
        const now = new Date();
        const [h, m] = v.split(":").map(Number);
        if (h * 60 + m <= now.getHours() * 60 + now.getMinutes()) return "That time has already passed.";
      }
      return true;
    },
    passengers: v => {
      const n = Number(v);
      return (Number.isInteger(n) && n >= 1 && n <= 14) || "Passengers must be between 1 and 14.";
    }
  };

  function setError(input, msg) {
    const field = input.closest(".field");
    field.classList.add("invalid");
    $(".error", field).textContent = msg;
    input.setAttribute("aria-invalid", "true");
  }
  function clearError(input) {
    const field = input.closest(".field");
    if (!field) return;
    field.classList.remove("invalid");
    const err = $(".error", field);
    if (err) err.textContent = "";
    input.removeAttribute("aria-invalid");
  }

  function readForm() {
    const fd = new FormData(form);
    return Object.fromEntries(fd.entries());
  }

  function validate(data) {
    let firstBad = null;
    Object.entries(rules).forEach(([name, rule]) => {
      const input = form.elements[name];
      const result = rule(data[name] || "", data);
      if (result !== true) {
        setError(input, result);
        if (!firstBad) firstBad = input;
      } else {
        clearError(input);
      }
    });
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  // Clear an error as soon as the user fixes the field
  $$("input, select, textarea", form).forEach(el => {
    el.addEventListener("input", () => clearError(el));
    el.addEventListener("change", () => clearError(el));
  });

  // ---------- Submit ----------
  form.addEventListener("submit", e => {
    e.preventDefault();
    formAlert.hidden = true;

    const data = readForm();
    if (!validate(data)) return;

    lastPayload = {
      full_name: data.full_name.trim(),
      phone: data.phone.replace(/[\s-]/g, ""),
      email: data.email.trim().toLowerCase(),
      service_type: data.service_type,
      pickup_location: data.pickup_location.trim(),
      destination: data.destination.trim(),
      trip_date: data.trip_date,
      trip_time: data.trip_time,
      passengers: Number(data.passengers),
      preferred_vehicle: data.preferred_vehicle || "No Preference",
      notes: (data.notes || "").trim(),
      source: "website",
      company: data.company || ""   // honeypot: empty for real users
    };
    sendBooking(lastPayload);
  });

  async function sendBooking(payload) {
    submitBtn.disabled = true;
    show("loading");
    startProgress();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      const text = await res.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch (_) { body = null; }
      if (Array.isArray(body)) body = body[0];

      if (!res.ok) {
        throw new Error((body && (body.message || body.error)) || ("The booking service returned an error (" + res.status + ")."));
      }
      if (!body || !body.booking_id) {
        throw new Error("The booking service sent an unexpected response. Please try again or call us.");
      }

      await finishProgress();
      renderResult(body);
      show("result");
    } catch (err) {
      stopProgress();
      let msg = err && err.message ? err.message : "Something went wrong.";
      if (err && err.name === "AbortError") {
        msg = "The booking service took too long to respond. Your booking may still have been saved. Please check before trying again, or call us.";
      } else if (err instanceof TypeError) {
        msg = "Could not reach the booking service. Check your internet connection and try again.";
      }
      $("#errMessage").textContent = msg;
      show("error");
    } finally {
      clearTimeout(timeout);
      submitBtn.disabled = false;
    }
  }

  // ---------- Loading progress ----------
  const stepEls = () => $$(".progress-steps li", views.loading);

  function startProgress() {
    stopProgress();
    const steps = stepEls();
    steps.forEach(li => li.classList.remove("active", "done"));
    let i = 0;
    steps[0].classList.add("active");
    progressTimer = setInterval(() => {
      if (i < steps.length - 1) {
        steps[i].classList.replace("active", "done");
        i += 1;
        steps[i].classList.add("active");
      }
    }, 3500);
  }
  function stopProgress() {
    if (progressTimer) clearInterval(progressTimer);
    progressTimer = null;
  }
  function finishProgress() {
    stopProgress();
    const steps = stepEls();
    return new Promise(resolve => {
      let i = 0;
      const tick = () => {
        if (i >= steps.length) return setTimeout(resolve, 250);
        steps[i].classList.remove("active");
        steps[i].classList.add("done");
        i += 1;
        setTimeout(tick, 180);
      };
      tick();
    });
  }

  // ---------- Result ----------
  function renderResult(r) {
    const matched = r.matched !== false && !!r.recommended_vehicle;
    const pill = $("#resStatus");
    pill.textContent = r.booking_status || (matched ? "MATCHED" : "RECEIVED");
    pill.classList.toggle("pending", !matched);

    $("#resTitle").textContent = matched ? "Your ride is matched" : "Booking received";
    $("#resMessage").textContent = r.message || "";
    $("#resBookingId").textContent = r.booking_id || "-";

    $("#resVehicleBlock").hidden = !matched;
    if (matched) {
      const cap = r.passenger_capacity ? " · " + r.passenger_capacity + " seats" : "";
      $("#resVehicle").textContent = r.recommended_vehicle || "-";
      $("#resType").textContent = (r.vehicle_type || "-") + cap;
      $("#resDriver").textContent = r.driver_name || "Assigned shortly";
      $("#resFare").textContent = r.estimated_fare || "-";
    }

    $("#resTrip").textContent = r.trip_summary || (lastPayload.pickup_location + " → " + lastPayload.destination);
    $("#resWhen").textContent = formatWhen(r.trip_date || lastPayload.trip_date, r.trip_time || lastPayload.trip_time);

    const reason = $("#resReason");
    reason.hidden = !(matched && r.match_reason);
    reason.textContent = r.match_reason || "";

    $("#resNext").textContent = r.next_action || "Our team will contact you to confirm your booking.";
  }

  // ---------- Buttons ----------
  $("#copyBtn").addEventListener("click", async () => {
    const id = $("#resBookingId").textContent;
    const btn = $("#copyBtn");
    try {
      await navigator.clipboard.writeText(id);
    } catch (_) {
      const t = document.createElement("textarea");
      t.value = id; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); } catch (e) { /* ignore */ }
      t.remove();
    }
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = "Copy"; }, 1600);
  });

  $("#newBookingBtn").addEventListener("click", () => {
    form.reset();
    $$(".field", form).forEach(f => f.classList.remove("invalid"));
    show("form");
    $("#book").scrollIntoView({ behavior: "smooth" });
  });
  $("#retryBtn").addEventListener("click", () => { if (lastPayload) sendBooking(lastPayload); });
  $("#editBtn").addEventListener("click", () => show("form"));

  // ---------- Helpers ----------
  function toLocalISODate(d) {
    const off = d.getTimezoneOffset();
    return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
  }
  function formatWhen(date, time) {
    if (!date) return "-";
    const d = new Date(date + "T" + (time || "00:00"));
    if (isNaN(d)) return date + (time ? " at " + time : "");
    const day = d.toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    return time ? day + ", " + time : day;
  }
})();
