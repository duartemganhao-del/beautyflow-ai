# BeautyFlow AI

**AI receptionist for aesthetic clinics.** BeautyFlow AI replaces manual, person-to-person WhatsApp booking with an AI assistant that answers client questions, books appointments into the clinic's real calendar and follows up with leads who did not book.

Built for small aesthetic and wellness clinics in Portugal, in European Portuguese, with GDPR (RGPD) compliance in mind. The demo runs on a fictitious clinic, *Clínica Aurora*.

![Booking simulator](docs/screenshots/simulator.png)

## What it does

- **AI booking assistant** – a Google Gemini model answers using only the clinic's own data (treatments, prices, opening hours) and turns conversations into booking requests. An "AI decision inspector" shows the detected intent and booking status for every message.
- **Real availability** – two-way calendar sync with Google Calendar and ICS feeds, so the assistant only offers free slots; each clinic also exposes its own `.ics` calendar.
- **Lead recovery** – conversations that did not end in a booking are saved as leads, and the AI drafts personalised follow-up messages to bring clients back.
- **WhatsApp Business integration** – webhook for the WhatsApp Cloud API with Meta signature verification, inbound message handling and automatic detection of GDPR opt-out requests.
- **Multi-clinic** – authentication, several clinics per account and an admin view.
- **Resilient by design** – a local fallback answers basic questions if the AI service is unavailable, and the last known calendar copy is used if an external calendar is down.

| Appointments | Lead recovery |
|---|---|
| ![Appointments](docs/screenshots/appointments.png) | ![Leads](docs/screenshots/leads.png) |

![WhatsApp architecture](docs/screenshots/whatsapp-architecture.png)

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express (`server.ts`, `server/`) |
| AI | Google Gemini (`@google/genai`) |
| Data | PostgreSQL (`pg`), in-memory store for local development |
| Integrations | WhatsApp Cloud API (Meta), Google Calendar API, ICS (`node-ical`) |
| Tests | Unit tests for scheduling, authentication, calendar sync, storage and the WhatsApp webhook |

## Project structure

```
server/            # AI engine, auth, calendar sync, data store (+ tests)
src/components/    # Simulator, appointments, leads, clinic settings, WhatsApp views
src/services/      # Gemini client
src/utils/         # Scheduling rules, WhatsApp webhook parsing, local AI fallback (+ tests)
server.ts          # Express API and app server
```

## Run locally

Prerequisites: Node.js 20+

```bash
npm install
cp .env.example .env.local   # add your GEMINI_API_KEY (other keys are optional)
npm run dev
```

Without `DATABASE_URL` the app uses an in-memory store; WhatsApp and Google Calendar variables are only needed for those integrations. See `.env.example` for the full list.

## Author

Duarte Ganhão – Computer Science and Engineering student at Instituto Superior Técnico (Lisbon).
