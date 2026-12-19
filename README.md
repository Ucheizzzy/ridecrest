# RideCrest Mobility website

```
index.html        page + all CSS (inline <style>)
app.js            browser logic: validation, loading and result states
api/book.js       Vercel serverless function: validates and forwards bookings to n8n
api/trip-form.js  redirects staff to the n8n Trip Completion form
```

The browser only ever calls `/api/book` on this site. The n8n URL and secret live in Vercel environment variables.

## 1. Environment variables (Vercel -> Project -> Settings -> Environment Variables)

| Name | Value |
|---|---|
| `N8N_WEBHOOK_URL` | `https://YOUR-N8N/webhook/ridecrest-booking` (production URL, workflow Active) |
| `N8N_WEBHOOK_SECRET` | a long random string, e.g. from `openssl rand -hex 32` |
| `TRIP_FORM_URL` | Workflow B Form Trigger production URL (optional) |
| `N8N_AUTH_HEADER` | optional, defaults to `X-RideCrest-Key` |

Redeploy after adding or changing variables.

## 2. Protect the n8n webhook

Receive Booking Request node -> Authentication: **Header Auth** -> new credential:
- Name: `X-RideCrest-Key`
- Value: the same string as `N8N_WEBHOOK_SECRET`

Requests without the key get 403 from n8n. CORS is no longer needed (the call is server to server).

## 3. Deploy

Push this folder to GitHub, import it on vercel.com (Framework Preset: Other), add the variables, deploy.
Or: `npm i -g vercel`, then `vercel --prod` in this folder.

## 4. Run locally

`/api` functions need the Vercel runtime: `vercel dev` (after `vercel link` and `vercel env pull`).
Opening index.html directly shows the page, but booking will not work without the API.
