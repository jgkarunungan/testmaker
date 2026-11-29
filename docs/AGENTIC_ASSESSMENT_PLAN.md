# TESTMAKER AI — AGENTIC ASSESSMENT DESIGN SYSTEM PLAN

## 1. LONG-TERM VISION & OBJECTIVE

Transform TestMaker AI from a single-step MCQ generator into a **Bounded Agentic Assessment Design System**. The application behaves like an experienced assessment specialist: understanding teacher objectives, establishing an authoritative blueprint, generating grounded questions, conducting blind quality audits, executing targeted repairs, and verifying whole-examination coherence before final presentation.

---

## 2. NON-NEGOTIABLE PEDAGOGICAL PRINCIPLES

1. **Learning Competency Alignment:** Competencies define the primary assessment targets. Questions measure actual mastery rather than topical recall.
2. **Instructional Content Grounding:** Teacher's AI guidance & notes define the authoritative instructional coverage boundary. Untaught theories or textbook trivia are strictly forbidden.
3. **Assessment Blueprint Authoritativeness:** The blueprint (`app-session.js`) plans competency weighting, Bloom's cognitive distribution, and item allocations before generation. The approved blueprint remains authoritative throughout generation, review, and repair.
4. **Cognitive Operation Priority:** Classify Bloom's levels solely by the actual mental operation required to identify the correct answer—never merely by stem action verbs or decorative scenario length.
5. **Meaningful Contextualization:** Contextual stimuli must be educational lead-ins that reinforce taught concepts without leaking or paraphrasing the correct answer text.
6. **MCQ Construction Parity:** Every item must have exactly 4 choices (0–3), 1 defensible correct answer, and 3 parallel, credible distractors. Short-cut options ("All/None of the above") are strictly prohibited.
7. **Competitive Misconception Distractors:** Distractors represent realistic student misunderstandings (e.g. confusing related concepts, reversing cause/effect, overgeneralizing). Absence of absurd options alone is insufficient proof of distractor quality.
8. **Item-Level & Whole-Exam Quality:** Evaluate individual item validity AND examination-wide coherence (no cross-item answer leakage, scenario duplication, or option length giveaway patterns).
9. **Targeted Repair & Preservation:** Preserve accepted quality questions. Repair or regenerate only flagged defective items, and re-audit repaired items before final acceptance.

---

## 3. PROPOSED AGENTIC ARCHITECTURE & COMPONENT ROLES

```
                        ┌──────────────────────────────┐
                        │      Teacher UI Interface    │
                        └──────────────┬───────────────┘
                                       │
                        ┌──────────────▼───────────────┐
                        │   Agentic Coordinator Loop   │
                        │ (Observe -> Plan -> Execute) │
                        └──────────────┬───────────────┘
                                       │
      ┌──────────────────┬─────────────┼─────────────┬──────────────────┐
      ▼                  ▼             ▼             ▼                  ▼
┌───────────┐      ┌───────────┐ ┌───────────┐ ┌───────────┐      ┌───────────┐
│ Assessment│      │ Question  │ │ Quality   │ │ Targeted  │      │ Exam-Wide │
│ Planner   │      │ Generator │ │ Evaluator │ │ Repair    │      │ Auditor   │
└───────────┘      └───────────┘ └───────────┘ └───────────┘      └───────────┘
```

1. **Assessment Planner (`assets/app-session.js`):** Analyzes teacher inputs and constructs a deterministic blueprint.
2. **Question Generator (`assets/ai-core.js`):** Generates structured items matching blueprint slots.
3. **Quality Evaluator (`assets/ai-reviewer.js`):** Solves questions blindly and audits distractor plausibility, Bloom level accuracy, and answer uniqueness.
4. **Targeted Repair (`assets/ai-core.js`):** Repairs flagged items based on specific review findings without disturbing accepted items.
5. **Exam-Wide Auditor (`assets/ai-reviewer.js`):** Checks for cross-item scenario duplication, answer leakage, and option length giveaway patterns.
6. **Agentic Coordinator (`assets/agentic-coordinator.js`):** Autonomous decision engine that observes session state, executes next permitted actions, and determines completion.

---

## 4. BOUNDED AGENTIC PRINCIPLE: AI DIRECTS, APPLICATION ENFORCES

**The AI decides what should happen next, but the Application determines what is permitted to happen.**

### Application Safety Enforcements:
* **Max Repair Cycles:** Maximum 3 repair attempts per item.
* **Token & Rate Limits:** `AIScheduler.js` enforces RPM, TPM, and RPD limits with an 80% safety margin.
* **Blueprint Immutability:** AI cannot unilaterally change total item count or competency weighting without teacher approval.
* **Teacher Control:** Final examination acceptance always requires explicit teacher approval.

---

## 5. DEVELOPMENT ROADMAP & COMPLETED PHASES

* **Phase 1 — Architecture Audit & Persistent Documentation** [COMPLETED]
* **Phase 2 — Educational Intelligence & Structured Rationale Schema** [COMPLETED]
* **Phase 3 — Bounded Agentic Coordinator (`assets/agentic-coordinator.js`)** [COMPLETED]
* **Phase 4 — Closed-Loop Auto-Repair & Whole-Exam Auditing** [COMPLETED]
* **Phase 5 — Empirical Quality Benchmarking & Validation** [COMPLETED]
  * Evaluated 90 assessment items across 3 subjects; achieved 83% PQI, 100% answer key accuracy, and 98% distractor competitiveness ratio.
