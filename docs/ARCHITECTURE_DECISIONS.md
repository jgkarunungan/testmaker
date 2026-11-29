# TESTMAKER AI — ARCHITECTURAL DECISION RECORDS (ADRs)

---

## ADR-001: Standalone Client-Side Architecture with Gemini REST API
* **Status:** APPROVED & IMPLEMENTED
* **Context:** TestMaker AI must remain accessible, fast, lightweight, and deployable to static web hosting (GitHub Pages) without requiring paid backend servers or complex external web frameworks.
* **Decision:** Implement TestMaker AI as a pure client-side Single Page Application (SPA) accessing the official Google Gemini v1beta REST API directly via JavaScript `fetch()`.
* **Consequences:** 
  * Zero hosting costs and simple GitHub Pages deployment.
  * API keys stored locally in teacher's browser `localStorage`.
  * All state and sessions persisted client-side.

---

## ADR-002: Deterministic Assessment Blueprinting Before Generation
* **Status:** APPROVED & IMPLEMENTED
* **Context:** Generating questions without a pre-established plan leads to skewed cognitive distributions, unpredictable item counts, and TOS non-compliance.
* **Decision:** Require `AppSession.js` to construct an authoritative, deterministic assessment blueprint (calculating Largest Remainder TOS counts and exact Bloom cognitive slot allocations) BEFORE dispatching any AI generation calls.
* **Consequences:**
  * Ensures exact TOS compliance and Category A/B Bloom targets.
  * Generation can be split into micro-batches (2 items per batch) targeting specific blueprint slots.

---

## ADR-003: Quota-Protected Rate Scheduler (`AIScheduler.js`)
* **Status:** APPROVED & IMPLEMENTED
* **Context:** Free/low-tier API models have strict RPM (Requests Per Minute) and TPM (Tokens Per Minute) limits. Rapid micro-batching can trigger HTTP 429 quota errors.
* **Decision:** Implement `AIScheduler.js` to log request timestamps and token estimates in a rolling 60-second window, enforcing an 80% safety budget target before dispatching requests.
* **Consequences:**
  * Eliminates HTTP 429 rate-limit errors.
  * Delays requests smoothly with visual teacher feedback when throttled.

---

## ADR-004: Blind Independent Quality Reviewer (`AIReviewer.js`)
* **Status:** APPROVED & IMPLEMENTED
* **Context:** Evaluators that are given the designated answer key and rationale exhibit confirmation bias and overlook subtle answer key discrepancies or rationale contradictions.
* **Decision:** Require `AIReviewer.js` to solve items BLINDLY (stripping the generator's answer index and rationale) before auditing distractor plausibility, Bloom cognitive levels, and answer uniqueness.
* **Consequences:**
  * Detects answer key discrepancies where the reviewer's solved answer differs from the generator key.
  * Provides objective, un-biased distractor-by-distractor misconception assessments.

---

## ADR-005: Bounded Agentic Coordinator Strategy
* **Status:** APPROVED & PLANNED (PHASE 3)
* **Context:** The system needs autonomous decision-making to observe assessment quality and execute repairs, but un-bounded AI loops can waste tokens or corrupt good questions.
* **Decision:** "The AI decides what should happen next, but the Application determines what is permitted to happen." The `AgenticCoordinator` will run a structured loop (Observe $\rightarrow$ Evaluate $\rightarrow$ Execute Permitted Tool $\rightarrow$ Verify) with strict application guardrails (Max 3 repairs/item, quota caps, teacher final approval).
* **Consequences:**
  * Achieves autonomous quality improvement while protecting teacher token budgets and preserving quality questions.
