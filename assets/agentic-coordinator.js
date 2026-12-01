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
            batchSize: 6,
            estimatedInitialRequests: AppLogic.estimateInitialRequests(session.blueprintSlots),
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
                        await this.executeGenerateMicroBatch(session, onThrottled, onProgress);
                        break;

                    case 'RUN_QUALITY_AUDIT':
                        await this.executeQualityAudit(session, onThrottled, onProgress);
                        break;

                    case 'REPAIR_DEFECTIVE_ITEMS':
                        await this.executeTargetedRepairs(session, onThrottled, onProgress);
                        break;

                    case 'AUDIT_EXAM_COHERENCE':
                        this.executeExamCoherenceAudit(session);
                        break;

                    case 'ESCALATE_TO_TEACHER':
                        session.stepState = 'ESCALATED';
                        session.lastMessage = nextAction.reason;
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
        if (!session.reviewReport || session.needsReaudit) {
            session.stepState = 'AUDITING';
            return {
                action: 'RUN_QUALITY_AUDIT',
                reason: "All items generated. Dispatching independent Blind AI Quality Audit."
            };
        }

        // Condition 3: Repair only clear correctness, scope, or cognitive-level defects.
        const reports = session.reviewReport.itemReports || [];
        const defectiveItems = reports.filter(item =>
            AppLogic.isAutoRepairEligible(item) &&
            (session.itemRepairCounts[item.itemId] || 0) < 3);

        if (defectiveItems.length > 0) {
            session.stepState = 'REPAIRING';
            return {
                action: 'REPAIR_DEFECTIVE_ITEMS',
                reason: `Repairing ${defectiveItems.length} items with clear correctness, scope, or cognitive-level defects.`
            };
        }

        // Condition 4: Stop for teacher judgment when a review is uncertain or incomplete.
        const teacherReviewItems = reports.filter(item => AppLogic.requiresTeacherReview(item));
        if (teacherReviewItems.length > 0) {
            return {
                action: 'ESCALATE_TO_TEACHER',
                reason: `${teacherReviewItems.length} item(s) need teacher review because the audit was uncertain or incomplete.`
            };
        }

        // Condition 5: Check if any clear defects exhausted the repair limit.
        const unresolvableItems = reports.filter(item =>
            AppLogic.isAutoRepairEligible(item) &&
            (session.itemRepairCounts[item.itemId] || 0) >= 3);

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
    async executeGenerateMicroBatch(session, onThrottled, onProgress = () => {}) {
        const appSess = AppSession.loadSavedSession();
        if (!appSess) throw new Error("No active AppSession found for micro-batch generation.");

        const pendingSlots = appSess.blueprintSlots.filter(s => s.status !== 'ACCEPTED');
        if (pendingSlots.length === 0) return;

        const firstCompTitle = pendingSlots[0].competencyTitle;
        const compSlots = pendingSlots.filter(s => s.competencyIndex === pendingSlots[0].competencyIndex
            && s.plannedBloomLevel === pendingSlots[0].plannedBloomLevel);
        const batchSlots = compSlots.slice(0, session.batchSize || 6);

        const acceptedSummary = appSess.blueprintSlots
            .filter(s => s.status === 'ACCEPTED' && s.acceptedQuestion)
            .map(s => ({
                competency: s.competencyTitle,
                stem: AppLogic.getItemStem(s.acceptedQuestion)
            }));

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

        try {
        const aiResult = await callGenerateMCQMicroBatch(inputs);

        if (aiResult && aiResult.success && aiResult.text) {
            let cleanJson = aiResult.text.trim();
            const start = cleanJson.indexOf('{');
            const end = cleanJson.lastIndexOf('}');
            if (start !== -1 && end !== -1) {
                cleanJson = cleanJson.substring(start, end + 1);
            }
            const parsedObj = AppLogic.parseAIJsonResponse(cleanJson);
            const questions = parsedObj.questions || (Array.isArray(parsedObj) ? parsedObj : []);

            questions.forEach((qItem, idx) => {
                if (idx < batchSlots.length) {
                    const slotId = batchSlots[idx].slotId;
                    const slotObj = appSess.blueprintSlots.find(s => s.slotId === slotId);
                    if (slotObj) {
                        const val = AppLogic.validateBlueprintQuestion(qItem, slotObj);
                        if (val.isValid) {
                            slotObj.acceptedQuestion = qItem;
                            slotObj.status = 'ACCEPTED';
                        }
                    }
                }
            });

            const accepted = batchSlots.filter(slot => slot.status === 'ACCEPTED').length;
            appSess.retryCount = accepted ? 0 : (appSess.retryCount || 0) + 1;
            if (accepted === batchSlots.length) session.batchSize = Math.min(6, (session.batchSize || 6) + 1);
            else if (batchSlots.length > 1) session.batchSize = Math.max(1, Math.floor(batchSlots.length / 2));
            AppSession.activeSession = appSess;
            AppSession.saveSession();
            if (appSess.retryCount >= 3) throw new Error('AI failed the assigned cognitive level or item format three times. Draft preserved; generation paused.');
            // Invalidate existing review report since new questions were generated
            session.reviewReport = null;
            session.examWideFindingsAudited = false;
        } else {
            throw new Error(aiResult ? aiResult.text : "AI micro-batch generation returned empty response.");
        }
        } catch (error) {
            // Retry a smaller batch only for malformed/truncated output, never for quota errors.
            if (batchSlots.length > 1 && (error instanceof SyntaxError || /MAX_TOKENS|truncat/i.test(error.message))) {
                session.batchSize = Math.max(1, Math.floor(batchSlots.length / 2));
                const message = `Response was incomplete. Retrying with batches of ${session.batchSize}; accepted questions are preserved.`;
                session.lastMessage = message;
                this.saveSession();
                onProgress('GENERATING', 'REDUCE_BATCH', message, session);
                return;
            }
            throw error;
        }
    },

    /**
     * TOOL ACTION 2: Run Blind Quality Audit
     */
    async executeQualityAudit(session, onThrottled, onProgress = () => {}) {
        const resultsSnapshot = this.buildResultsSnapshotFromBlueprint();
        if (!resultsSnapshot || resultsSnapshot.length === 0) throw new Error("No examination items available to audit.");

        const report = await AIReviewer.reviewAssessment(resultsSnapshot, {
            apiKey: session.apiKey,
            selectedModel: session.selectedModel,
            thinkingLevel: session.thinkingLevel,
            onThrottled: onThrottled,
            reuseUnchangedReviews: true,
            onReuse: (reused, total) => {
                const message = `Reusing ${reused} unchanged question reviews; ${total - reused} questions need AI review.`;
                session.lastMessage = message;
                onProgress('AUDITING', 'REUSE_REVIEWS', message, session);
            },
            onProgress: (first, last, total) => {
                const message = `Reviewing questions ${first}–${last} of ${total}.`;
                session.lastMessage = message;
                onProgress('AUDITING', 'REVIEW_BATCH', message, session,
                    { phase: 'audit', completed: first - 1, total });
            }
        });

        session.reviewReport = report;
        session.needsReaudit = false;
        session.examWideFindingsAudited = false;
    },

    /**
     * TOOL ACTION 3: Execute Targeted Repairs
     */
    async executeTargetedRepairs(session, onThrottled, onProgress = () => {}) {
        if (!session.reviewReport || !Array.isArray(session.reviewReport.itemReports)) return;

        const appSess = AppSession.loadSavedSession();
        if (!appSess) throw new Error("AppSession not found for repair execution.");
        const defectiveReports = session.reviewReport.itemReports.filter(item =>
            AppLogic.isAutoRepairEligible(item) && (session.itemRepairCounts[item.itemId] || 0) < 3);
        const total = defectiveReports.length;

        // Repairs invalidate the audit, including when a request fails partway through a round.
        session.needsReaudit = true;
        session.examWideFindingsAudited = false;

        const publish = (action, message, completed, index, attempt, itemId) => {
            session.currentAction = action;
            session.lastMessage = message;
            session.repairProgress = { phase: 'repair', completed, total, index, attempt, itemId };
            this.recordAction(action, message);
            this.saveSession();
            onProgress('REPAIRING', action, message, session, session.repairProgress);
        };

        for (const [index, itemReport] of defectiveReports.entries()) {
            const itemId = itemReport.itemId;
            const origMeta = AppReviewSession.activeSession?.originalItemMap[itemId];
            // New reviews retain the exact slot ID. Older saved reviews resolve within
            // their competency group; micro-batch size is unrelated to competency size.
            const slotObj = origMeta?.slotId
                ? appSess.blueprintSlots.find(slot => slot.slotId === origMeta.slotId)
                : origMeta && appSess.blueprintSlots.filter(slot =>
                    slot.status === 'ACCEPTED' && slot.competencyTitle === origMeta.competency)[origMeta.qIdx];
            if (!origMeta || !slotObj) {
                const message = `Repair ${index + 1}/${total} could not locate question ${itemId}. Draft preserved; repair stopped.`;
                publish('REPAIR_FAILED', message, index, index + 1, 0, itemId);
                throw new Error(message);
            }

            const attempts = (session.itemRepairCounts[itemId] || 0) + 1;
            session.itemRepairCounts[itemId] = attempts;
            const questionNumber = appSess.blueprintSlots.indexOf(slotObj) + 1;
            const label = `Repair ${index + 1}/${total} — question ${questionNumber}, attempt ${attempts}/3`;
            publish('REPAIR_ITEM', `${label}: requesting AI revision (${origMeta.competency}).`,
                index, index + 1, attempts, itemId);

            try {
                const issueText = (itemReport.issues || []).map(issue =>
                    `${issue.criterion} [${issue.severity}]: ${issue.explanation} -> ${issue.suggested_correction || ''}`).join('\n');
                const repairResult = await callRefineSingleMCQ({
                    apiKey: session.apiKey,
                    subject: session.subjectName,
                    competency: itemReport.competency,
                    notes: origMeta.notes || '',
                    questionItem: slotObj.acceptedQuestion,
                    reviewFinding: issueText,
                    selectedModel: session.selectedModel,
                    thinkingLevel: session.thinkingLevel,
                    onThrottled
                });
                if (!repairResult?.success || !repairResult.text) {
                    throw new Error(repairResult?.text || 'AI returned an empty repair response.');
                }

                let cleanJson = repairResult.text.trim();
                const start = cleanJson.indexOf('{');
                const end = cleanJson.lastIndexOf('}');
                if (start !== -1 && end !== -1) cleanJson = cleanJson.substring(start, end + 1);
                const repairedQ = AppLogic.parseAIJsonResponse(cleanJson);
                const validation = AppLogic.validateBlueprintQuestion(repairedQ, slotObj);
                if (!validation.isValid) {
                    publish('REPAIR_REJECTED', `${label}: invalid revision (${validation.error}). Previous question retained.`,
                        index + 1, index + 1, attempts, itemId);
                    continue;
                }

                slotObj.acceptedQuestion = repairedQ;
                // Progress rendering may reload the session from storage while AI is pending.
                // Persist the blueprint copy that actually received this revision.
                AppSession.activeSession = appSess;
                AppSession.saveSession();
                publish('REPAIR_SAVED', `${label}: revision saved; quality re-review pending.`,
                    index + 1, index + 1, attempts, itemId);
            } catch (error) {
                publish('REPAIR_FAILED', `${label}: ${error.message}. Draft preserved; repair paused.`,
                    index, index + 1, attempts, itemId);
                throw error;
            }
        }

        session.reviewReport = null;
        publish('REPAIR_ROUND_COMPLETE', `Repair round finished (${total}/${total} processed). Starting quality re-review.`,
            total, total, 0, null);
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
                const key = slot.competencyIndex;
                if (!compMap.has(key)) {
                    compMap.set(key, {
                        competency: title,
                        competencyId: slot.competencyId,
                        competencyIndex: key,
                        bank: slot.bank || null,
                        identified_competency_level: slot.cognitiveCeiling,
                        notes: slot.notes,
                        hours: slot.hours,
                        questions: [],
                        blueprintSlotIds: [],
                        examTitle: appSess.examTitle || 'Assessment',
                        subjectName: appSess.subjectName || this.activeSession?.subjectName || 'Subject',
                        category: appSess.category || this.activeSession?.category || 'A'
                    });
                }
                compMap.get(key).questions.push(slot.acceptedQuestion);
                compMap.get(key).blueprintSlotIds.push(slot.slotId);
            }
        });

        return Array.from(compMap.values());
    },

    validateCompletedResultsSnapshot(results) {
        const appSess = AppSession.loadSavedSession();
        if (!appSess || !Array.isArray(appSess.blueprintSlots) || !Array.isArray(results)) {
            throw new Error('Cannot verify final competency coverage without the active exam blueprint.');
        }

        const expectedByCompetency = new Map();
        appSess.blueprintSlots.forEach(slot => {
            if (!Number.isInteger(slot.competencyIndex)) {
                throw new Error('The exam blueprint is missing a competency identity. Please restart generation.');
            }
            if (slot.status !== 'ACCEPTED' || !slot.acceptedQuestion) {
                throw new Error(`Competency "${slot.competencyTitle}" still has an unfinished question slot.`);
            }
            if (!expectedByCompetency.has(slot.competencyIndex)) expectedByCompetency.set(slot.competencyIndex, []);
            expectedByCompetency.get(slot.competencyIndex).push(slot.slotId);
        });

        if (results.length !== expectedByCompetency.size) {
            throw new Error(`Final exam has ${results.length} competency groups, but its blueprint requires ${expectedByCompetency.size}. No exam was finalized.`);
        }

        const actualByCompetency = new Map();
        results.forEach(result => {
            if (!Number.isInteger(result.competencyIndex) || actualByCompetency.has(result.competencyIndex)) {
                throw new Error('Final exam groups are missing or duplicating competency identities. No exam was finalized.');
            }
            const questions = AppLogic.getQuestions(result);
            const ids = questions.map((question, index) => question.slotId || result.blueprintSlotIds?.[index]).filter(Boolean);
            actualByCompetency.set(result.competencyIndex, ids);
        });

        expectedByCompetency.forEach((expectedSlotIds, competencyIndex) => {
            const actualSlotIds = actualByCompetency.get(competencyIndex);
            if (!actualSlotIds || actualSlotIds.length !== expectedSlotIds.length ||
                expectedSlotIds.some(slotId => !actualSlotIds.includes(slotId))) {
                const title = appSess.blueprintSlots.find(slot => slot.competencyIndex === competencyIndex)?.competencyTitle || `#${competencyIndex + 1}`;
                throw new Error(`Final exam does not contain all planned questions for competency "${title}". No exam was finalized.`);
            }
        });

        const generatedItems = Array.from(actualByCompetency.values()).reduce((sum, ids) => sum + ids.length, 0);
        if (generatedItems !== appSess.totalRequestedItems) {
            throw new Error(`Final exam contains ${generatedItems} questions; the blueprint requires ${appSess.totalRequestedItems}. No exam was finalized.`);
        }

        return { competencyCount: expectedByCompetency.size, itemCount: generatedItems };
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
