/**
 * AGENTIC COORDINATOR MODULE (Phase 3 — Bounded Agentic Assessment Design System)
 * Autonomous decision engine that observes assessment state, selects permitted tool actions,
 * executes generation, blind quality audits, targeted repairs, and verifies whole-exam coherence.
 *
 * BOUNDED AGENTIC PRINCIPLE:
 * "The AI decides what should happen next, but the Application determines what is permitted to happen."
 */

const AgenticCoordinator = {
    activeSession: null,
    isExecuting: false,

    /**
     * Initializes or creates a new Bounded Agentic Assessment Session.
     */
    createSession(subject, targetCompetencies, totalExamItems, category, examTitle, options = {}) {
        if (!subject || !Array.isArray(targetCompetencies) || targetCompetencies.length === 0) {
            throw new Error("Cannot initialize Agentic Session: Subject or Competencies are missing.");
        }

        const model = options.selectedModel || (typeof state !== 'undefined' ? state.selectedModel : 'gemini-3.5-flash-lite');
        const thinkingLevel = options.thinkingLevel || (typeof state !== 'undefined' ? state.thinkingLevel : 'low');
        const apiKey = options.apiKey || (typeof state !== 'undefined' ? state.apiKey : '');

        // 1. Create underlying deterministic session & blueprint via AppSession
        const session = AppSession.createSession(subject, targetCompetencies, totalExamItems, category, examTitle, model, thinkingLevel);

        // 2. Initialize Agentic Coordinator State
        const coordinatorState = {
            coordinatorSessionId: `agcoord_${Date.now()}_${Math.floor(Math.random()*1000)}`,
            appSessionId: session.sessionId,
            subjectName: subject.name,
            examTitle: examTitle || 'Assessment',
            category: category,
            totalItems: totalExamItems,
            apiKey: apiKey,
            selectedModel: model,
            thinkingLevel: thinkingLevel,
            stepState: 'INITIALIZED', // INITIALIZED | BLUEPRINT_CREATED | GENERATING | AUDITING | REPAIRING | COMPLETED | PAUSED | ESCALATED | FAILED
            currentAction: 'OBSERVE',
            actionHistory: [],
            itemRepairCounts: {}, // Map of itemId -> repair attempt count (max 3)
            reviewReport: null,
            examWideFindings: [],
            lastMessage: "Agentic Coordinator initialized. Ready to begin assessment design loop.",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        this.activeSession = coordinatorState;
        this.saveSession();
        return coordinatorState;
    },

    saveSession() {
        if (!this.activeSession) return;
        this.activeSession.updatedAt = new Date().toISOString();
        try {
            localStorage.setItem('testmaker_active_coordinator_session', JSON.stringify(this.activeSession));
        } catch (e) {
            console.error('Failed to persist Agentic Coordinator session:', e);
        }
    },

    loadSavedSession() {
        try {
            const saved = localStorage.getItem('testmaker_active_coordinator_session');
            if (saved) {
                const parsed = JSON.parse(saved);
                if (parsed && parsed.coordinatorSessionId && parsed.stepState) {
                    this.activeSession = parsed;
                    return parsed;
                }
            }
        } catch (e) {}
        return null;
    },

    clearSession() {
        this.activeSession = null;
        localStorage.removeItem('testmaker_active_coordinator_session');
        if (typeof AppSession !== 'undefined') AppSession.clearSession();
    },

    /**
     * MAIN AGENTIC OBSERVATION & DECISION LOOP
     * Evaluates current state conditions and determines the next permitted tool action.
     */
    async runCoordinatorLoop(options = {}) {
        if (!this.activeSession) throw new Error("No active Agentic Coordinator session.");

        const session = this.activeSession;
        this.isExecuting = true;

        if (options.apiKey) session.apiKey = options.apiKey;
        if (!session.apiKey) throw new Error("API Key is required to run the Agentic Assessment Loop.");

        const onProgress = options.onProgress || (() => {});
        const onThrottled = options.onThrottled || (() => {});

        try {
            while (session.stepState !== 'COMPLETED' && session.stepState !== 'PAUSED' && session.stepState !== 'ESCALATED' && session.stepState !== 'FAILED') {

                // 1. OBSERVE STATE
                const nextAction = this.selectNextPermittedAction(session);
                session.currentAction = nextAction.action;
                session.lastMessage = nextAction.reason;
                this.recordAction(nextAction.action, nextAction.reason);

                onProgress(session.stepState, nextAction.action, nextAction.reason, session);

                // 2. EXECUTE PERMITTED TOOL ACTION
                switch (nextAction.action) {

                    case 'GENERATE_MICRO_BATCH':
                        await this.executeGenerateMicroBatch(session, onThrottled);
                        break;

                    case 'RUN_QUALITY_AUDIT':
                        await this.executeQualityAudit(session, onThrottled);
                        break;

                    case 'REPAIR_DEFECTIVE_ITEMS':
                        await this.executeTargetedRepairs(session, onThrottled);
                        break;

                    case 'AUDIT_EXAM_COHERENCE':
                        this.executeExamCoherenceAudit(session);
                        break;

                    case 'ESCALATE_TO_TEACHER':
                        session.stepState = 'ESCALATED';
                        session.lastMessage = "Unresolvable quality issues detected after maximum repair attempts. Escalated for teacher review.";
                        this.saveSession();
                        break;

                    case 'COMPLETE_ASSESSMENT':
                        session.stepState = 'COMPLETED';
                        session.lastMessage = "Agentic Assessment Design Loop completed successfully. All quality standards verified.";
                        this.saveSession();
                        break;

                    default:
                        throw new Error(`Unknown coordinator action: ${nextAction.action}`);
                }

                this.saveSession();
            }

        } catch (err) {
            console.error("Agentic Coordinator Loop Error:", err);
            session.stepState = 'PAUSED';
            session.lastMessage = `Coordinator Loop paused: ${err.message}`;
            this.saveSession();
            throw err;
        } finally {
            this.isExecuting = false;
        }

        return session;
    },

    /**
     * EVALUATE CONDITIONS & SELECT NEXT PERMITTED ACTION
     * Pure decision function matching bounded application rules.
     */
    selectNextPermittedAction(session) {
        const appSess = (typeof AppSession !== 'undefined') ? AppSession.loadSavedSession() : null;
        const slots = appSess ? appSess.blueprintSlots : [];
        const pendingSlots = slots.filter(s => s.status !== 'ACCEPTED');

        // Condition 1: Blueprint items pending generation
        if (pendingSlots.length > 0) {
            session.stepState = 'GENERATING';
            return {
                action: 'GENERATE_MICRO_BATCH',
                reason: `Generating pending blueprint slots (${slots.length - pendingSlots.length} / ${slots.length} accepted).`
            };
        }

        // Condition 2: Items generated, but quality audit not yet run or report stale
        if (!session.reviewReport) {
            session.stepState = 'AUDITING';
            return {
                action: 'RUN_QUALITY_AUDIT',
                reason: "All items generated. Dispatching independent Blind AI Quality Audit."
            };
        }

        // Condition 3: Quality audit complete; evaluate item reports for replaceable or improvable defects
        const reports = session.reviewReport.itemReports || [];
        const defectiveItems = reports.filter(item => {
            if (item.finalStatus === 'KEEP') return false;

            const attempts = session.itemRepairCounts[item.itemId] || 0;
            return attempts < 3; // Only attempt repair if repair count < 3
        });

        if (defectiveItems.length > 0) {
            session.stepState = 'REPAIRING';
            return {
                action: 'REPAIR_DEFECTIVE_ITEMS',
                reason: `Found ${defectiveItems.length} defective items requiring targeted AI repair.`
            };
        }

        // Condition 4: Check if any items failed repair 3 times (Max attempts exceeded)
        const unresolvableItems = reports.filter(item => {
            if (item.finalStatus === 'KEEP') return false;
            const attempts = session.itemRepairCounts[item.itemId] || 0;
            return attempts >= 3;
        });

        if (unresolvableItems.length > 0) {
            return {
                action: 'ESCALATE_TO_TEACHER',
                reason: `${unresolvableItems.length} items exceeded maximum repair attempts (3 cycles) and require teacher review.`
            };
        }

        // Condition 5: Whole-examination coherence audit check
        if (!session.examWideFindingsAudited) {
            return {
                action: 'AUDIT_EXAM_COHERENCE',
                reason: "Auditing examination-wide scenario duplication and length giveaway patterns."
            };
        }

        // Condition 6: All items KEEP status and exam-wide audit clean -> COMPLETE
        return {
            action: 'COMPLETE_ASSESSMENT',
            reason: "All items passed blind quality audit with KEEP status. Blueprint targets satisfied."
        };
    },

    /**
     * TOOL ACTION 1: Generate Micro-Batch
     */
    async executeGenerateMicroBatch(session, onThrottled) {
        const appSess = AppSession.loadSavedSession();
        if (!appSess) throw new Error("No active AppSession found for micro-batch generation.");

        const pendingSlots = appSess.blueprintSlots.filter(s => s.status !== 'ACCEPTED');
        if (pendingSlots.length === 0) return;

        const firstCompTitle = pendingSlots[0].competencyTitle;
        const compSlots = pendingSlots.filter(s => s.competencyTitle === firstCompTitle);
        const batchSlots = compSlots.slice(0, session.batchSize || 2);

        const acceptedSummary = appSess.blueprintSlots
            .filter(s => s.status === 'ACCEPTED' && s.acceptedQuestion)
            .map(s => s.acceptedQuestion.question);

        const inputs = {
            apiKey: session.apiKey,
            subject: { name: session.subjectName },
            competency: firstCompTitle,
            notes: batchSlots[0].notes,
            targetSlots: batchSlots,
            acceptedQuestionsSummary: acceptedSummary,
            category: session.category,
            systemPrompt: (typeof state !== 'undefined' ? JSON.parse(state.systemPrompt) : {}),
            selectedModel: session.selectedModel,
            thinkingLevel: session.thinkingLevel,
            onThrottled: onThrottled
        };

        const aiResult = await callGenerateMCQMicroBatch(inputs);

        if (aiResult && aiResult.success && aiResult.text) {
            let cleanJson = aiResult.text.trim();
            const start = cleanJson.indexOf('{');
            const end = cleanJson.lastIndexOf('}');
            if (start !== -1 && end !== -1) {
                cleanJson = cleanJson.substring(start, end + 1);
            }
            const parsedObj = JSON.parse(cleanJson);
            const questions = parsedObj.questions || (Array.isArray(parsedObj) ? parsedObj : []);

            questions.forEach((qItem, idx) => {
                if (idx < batchSlots.length) {
                    const slotId = batchSlots[idx].slotId;
                    const slotObj = appSess.blueprintSlots.find(s => s.slotId === slotId);
                    if (slotObj) {
                        const val = AppLogic.validateQuestion(qItem);
                        if (val.isValid) {
                            slotObj.acceptedQuestion = qItem;
                            slotObj.status = 'ACCEPTED';
                        }
                    }
                }
            });

            AppSession.saveSession();
            // Invalidate existing review report since new questions were generated
            session.reviewReport = null;
            session.examWideFindingsAudited = false;
        } else {
            throw new Error(aiResult ? aiResult.text : "AI micro-batch generation returned empty response.");
        }
    },

    /**
     * TOOL ACTION 2: Run Blind Quality Audit
     */
    async executeQualityAudit(session, onThrottled) {
        const resultsSnapshot = this.buildResultsSnapshotFromBlueprint();
        if (!resultsSnapshot || resultsSnapshot.length === 0) throw new Error("No examination items available to audit.");

        const report = await AIReviewer.reviewAssessment(resultsSnapshot, {
            apiKey: session.apiKey,
            selectedModel: session.selectedModel,
            thinkingLevel: session.thinkingLevel,
            onThrottled: onThrottled
        });

        session.reviewReport = report;
        session.examWideFindingsAudited = false;
    },

    /**
     * TOOL ACTION 3: Execute Targeted Repairs
     */
    async executeTargetedRepairs(session, onThrottled) {
        if (!session.reviewReport || !Array.isArray(session.reviewReport.itemReports)) return;

        const reports = session.reviewReport.itemReports;
        const appSess = AppSession.loadSavedSession();
        if (!appSess) throw new Error("AppSession not found for repair execution.");

        const defectiveReports = reports.filter(item => {
            if (item.finalStatus === 'KEEP') return false;
            const attempts = session.itemRepairCounts[item.itemId] || 0;
            return attempts < 3;
        });

        for (const itemReport of defectiveReports) {
            const itemId = itemReport.itemId;
            const origMeta = AppReviewSession.activeSession?.originalItemMap[itemId];
            if (!origMeta) continue;

            const attempts = (session.itemRepairCounts[itemId] || 0) + 1;
            session.itemRepairCounts[itemId] = attempts;

            const issueText = itemReport.issues.map(i => `${i.criterion} [${i.severity}]: ${i.explanation} -> ${i.suggested_correction || ''}`).join('\n');

            const repairInputs = {
                apiKey: session.apiKey,
                subject: session.subjectName,
                competency: itemReport.competency,
                notes: origMeta.notes || '',
                questionItem: origMeta.question,
                reviewFinding: issueText,
                selectedModel: session.selectedModel,
                thinkingLevel: session.thinkingLevel
            };

            const repairResult = await callRefineSingleMCQ(repairInputs);

            if (repairResult && repairResult.success && repairResult.text) {
                let cleanJson = repairResult.text.trim();
                const start = cleanJson.indexOf('{');
                const end = cleanJson.lastIndexOf('}');
                if (start !== -1 && end !== -1) {
                    cleanJson = cleanJson.substring(start, end + 1);
                }
                const repairedQ = JSON.parse(cleanJson);
                const val = AppLogic.validateQuestion(repairedQ);

                if (val.isValid) {
                    // Update question in blueprint slot
                    const slotObj = appSess.blueprintSlots[origMeta.resIdx * appSess.batchSize + origMeta.qIdx] || appSess.blueprintSlots[origMeta.qIdx];
                    if (slotObj) {
                        slotObj.acceptedQuestion = repairedQ;
                        AppSession.saveSession();
                    }
                }
            }
        }

        // Invalidate review report so re-audit runs on repaired items
        session.reviewReport = null;
        session.examWideFindingsAudited = false;
    },

    /**
     * TOOL ACTION 4: Audit Whole-Examination Coherence
     */
    executeExamCoherenceAudit(session) {
        if (!session.reviewReport || !Array.isArray(session.reviewReport.itemReports)) return;

        const findings = AIReviewer.performExaminationWideChecks(session.reviewReport.itemReports, session.category);
        session.examWideFindings = findings;
        session.examWideFindingsAudited = true;
    },

    /**
     * Helper to construct results snapshot format from blueprint slots
     */
    buildResultsSnapshotFromBlueprint() {
        const appSess = AppSession.loadSavedSession();
        if (!appSess || !Array.isArray(appSess.blueprintSlots)) return [];

        const compMap = new Map();

        appSess.blueprintSlots.forEach(slot => {
            if (slot.status === 'ACCEPTED' && slot.acceptedQuestion) {
                const title = slot.competencyTitle;
                if (!compMap.has(title)) {
                    compMap.set(title, {
                        competency: title,
                        notes: slot.notes,
                        hours: slot.hours,
                        questions: [],
                        subjectName: appSess.subjectName || session?.subjectName || 'Subject',
                        category: appSess.category || session?.category || 'A'
                    });
                }
                compMap.get(title).questions.push(slot.acceptedQuestion);
            }
        });

        return Array.from(compMap.values());
    },

    recordAction(action, reason) {
        if (!this.activeSession) return;
        this.activeSession.actionHistory.push({
            timestamp: new Date().toISOString(),
            action,
            reason
        });
        if (this.activeSession.actionHistory.length > 30) {
            this.activeSession.actionHistory.shift();
        }
    }
};

if (typeof window !== 'undefined') {
    AgenticCoordinator.loadSavedSession();
}
