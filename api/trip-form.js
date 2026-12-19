/*
 * RideCrest Mobility | GET /api/trip-form
 * Redirects drivers and staff to the n8n Trip Completion form.
 * Environment variable: TRIP_FORM_URL (the Form Trigger's Production URL)
 */
module.exports = function handler(req, res) {
  const url = process.env.TRIP_FORM_URL;
  if (!url) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.status(404).send("Trip completion form is not configured yet.");
  }
  res.setHeader("Cache-Control", "no-store");
  res.writeHead(302, { Location: url });
  res.end();
};
