# Multilingual Assistant Policy — Suvra Technologies

This policy specifies language detection, deterministic FAQ coverage, system-prompt language alignment, and regional business communication standards across **English**, **Hindi (Devanagari)**, and **Hinglish (Romanized Hindi)**.

---

## 1. Automatic Language Detection (`language.ts` & `faqEngine.ts`)

Both client (`src/services/faqEngine.ts`) and Worker (`workers/suvra-api/src/lib/assistant/language.ts`) normalize queries across three supported modes (`AssistantLanguage = 'en' | 'hi' | 'hinglish'`):

1. **Hindi (`hi`)**: Triggered immediately whenever Devanagari Unicode characters (`[\u0900-\u097F]`) appear in the visitor message (or explicitly passed via `body.language` when matching script).
2. **Hinglish (`hinglish`)**: Triggered by natural Indian conversational tokens (e.g., `kya`, `kaise`, `kitna`, `kitne`, `chahiye`, `banwana`, `banani`, `kharcha`, `karna`, `samjhao`, `paisa`, `madad`, `sampark`, `hai`, `hain`, `milega`, `batayein`).
3. **English (`en`)**: Default fallback for standard global English enquiries.

---

## 2. Deterministic & Grounded Response Guarantees

- **Language Parity**: Each seeded corporate entry and all 14 service knowledge entries carry dedicated `summaryEn`, `summaryHi`, and `summaryHinglish` texts so deterministic FAQ hits and kill-switch/quota fallbacks reply in the visitor's active language without AI inference cost.
- **Multilingual Token Budgeting**: UTF-8 byte-based token estimation (`Math.ceil(byteLen / 3)`) intentionally allocates sufficient token & Neuron headroom for Devanagari (`3` bytes/char) prompts and outputs so Hindi responses are never under-reserved or truncated artificially.
- **Commercial Consistency Across Languages**:
  - Regardless of language, public monetary messaging adheres exclusively to **Indian Rupees (`INR`, `₹`, `en-IN`)**.
  - Whenever pricing publication is disabled or unapproved, English, Hindi, and Hinglish replies consistently guide visitors to **`Custom Pricing` / `Request a Quote`** rather than fabricating estimates or quoting USD.
- **Localized Action Labels**: `buildApprovedActions()` pairs responses with verified routes (`/start-a-project`, `/services/:slug`, `/contact`, `/privacy-policy`) and pre-filled Business WhatsApp handoffs (`https://wa.me/917281921311`).
