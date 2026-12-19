/*
 * RideCrest Mobility | POST /api/book
 *
 * Vercel serverless function that sits between the website and n8n.
 * - The n8n webhook URL and secret come from Vercel environment variables,
 *   so they never reach the browser.
 * - Every field is validated again on the server (never trust the browser).
 * - n8n is called with a secret header, so n8n can reject anything that
 *   does not come from this function.
 *
 * Environment variables (Vercel -> Project -> Settings -> Environment Variables):
 *   N8N_WEBHOOK_URL     required  e.g. https://your-n8n.example.com/webhook/ridecrest-booking
 *   N8N_WEBHOOK_SECRET  required  long random string, same value as the n8n Header Auth credential
 *   N8N_AUTH_HEADER     optional  header name, defaults to X-RideCrest-Key
 */

const SERVICE_TYPES = ["Airport Transfer", "City Ride", "Executive Pickup", "Intercity Travel"];
const VEHICLE_TYPES = ["No Preference", "Standard Sedan", "Executive Sedan", "SUV", "Van"];
const PHONE_RE = /^(?:0[789][01]\d{8}|\+?234[789][01]\d{8})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const N8N_TIMEOUT_MS = 55000;

async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ message: "Method not allowed." });
  }

  const webhookUrl = process.env.N8N_WEBHOOK_URL;
  const secret = process.env.N8N_WEBHOOK_SECRET;
  const headerName = process.env.N8N_AUTH_HEADER || "X-RideCrest-Key";
  if (!webhookUrl || !secret) {
    console.error("Missing N8N_WEBHOOK_URL or N8N_WEBHOOK_SECRET environment variable");
    return res.status(500).json({ message: "Booking service is not configured. Please call us to book." });
  }

  // Vercel parses JSON bodies automatically; fall back to manual parse just in case.
  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (_) { body = null; }
  }
  if (!body || typeof body !== "object") {
    return res.status(400).json({ message: "Invalid request." });
  }

  // Honeypot: real users never fill this hidden field.
  if (body.company) {
    return res.status(400).json({ message: "Invalid request." });
  }

  const result = validate(body);
  if (result.error) {
    return res.status(400).json({ message: result.error });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), N8N_TIMEOUT_MS);

  try {
    const n8nRes = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        [headerName]: secret,
        "ngrok-skip-browser-warning": "true"   // harmless when not using ngrok
      },
      body: JSON.stringify(result.booking),
      signal: controller.signal
    });

    const text = await n8nRes.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    if (Array.isArray(data)) data = data[0];

    if (!n8nRes.ok || !data || !data.booking_id) {
      // Log details for you (Vercel -> Logs); show the customer a clean message.
      console.error("n8n error", n8nRes.status, text.slice(0, 500));
      return res.status(502).json({ message: "We couldn't complete your booking right now. Please try again in a moment or call us." });
    }

    return res.status(200).json(pickResponse(data));
  } catch (err) {
    const timedOut = err && err.name === "AbortError";
    console.error("n8n request failed", timedOut ? "timeout" : err);
    return res.status(timedOut ? 504 : 502).json({
      message: timedOut
        ? "The booking service took too long to respond. Your booking may still have been saved. Please check before trying again, or call us."
        : "We couldn't reach the booking service. Please try again in a moment."
    });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = handler;
module.exports.config = { maxDuration: 60 };

function validate(b) {
  const str = (v, max) => (typeof v === "string" || typeof v === "number") ? String(v).trim().slice(0, max) : "";

  const booking = {
    full_name: str(b.full_name, 80),
    phone: str(b.phone, 16).replace(/[\s-]/g, ""),
    email: str(b.email, 120).toLowerCase(),
    service_type: str(b.service_type, 40),
    pickup_location: str(b.pickup_location, 120),
    destination: str(b.destination, 120),
    trip_date: str(b.trip_date, 10),
    trip_time: str(b.trip_time, 5),
    passengers: Number(b.passengers),
    preferred_vehicle: str(b.preferred_vehicle, 40) || "No Preference",
    notes: str(b.notes, 400),
    source: "website"
  };

  if (booking.full_name.length < 3) return { error: "Please enter your full name." };
  if (!PHONE_RE.test(booking.phone)) return { error: "Enter a valid Nigerian phone number." };
  if (!EMAIL_RE.test(booking.email)) return { error: "Enter a valid email address." };
  if (!SERVICE_TYPES.includes(booking.service_type)) return { error: "Choose a valid service." };
  if (booking.pickup_location.length < 3) return { error: "Enter a pickup location." };
  if (booking.destination.length < 3) return { error: "Enter a destination." };
  if (!DATE_RE.test(booking.trip_date) || isNaN(Date.parse(booking.trip_date))) return { error: "Choose a valid date." };
  if (!TIME_RE.test(booking.trip_time)) return { error: "Choose a valid time." };
  if (!Number.isInteger(booking.passengers) || booking.passengers < 1 || booking.passengers > 14) {
    return { error: "Passengers must be between 1 and 14." };
  }
  if (!VEHICLE_TYPES.includes(booking.preferred_vehicle)) return { error: "Choose a valid vehicle type." };

  // Date must not be in the past (Lagos time, allowing for the user's clock being slightly off).
  const lagosToday = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);
  if (booking.trip_date < lagosToday) return { error: "Trip date cannot be in the past." };

  return { booking };
}

// Only pass known fields back to the browser.
function pickResponse(d) {
  const keys = [
    "matched", "booking_id", "booking_status", "recommended_vehicle", "vehicle_type",
    "passenger_capacity", "driver_name", "estimated_fare", "match_reason",
    "trip_summary", "trip_date", "trip_time", "message", "next_action"
  ];
  const out = {};
  keys.forEach(k => { if (d[k] !== undefined) out[k] = d[k]; });
  return out;
}
