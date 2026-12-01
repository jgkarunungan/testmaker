/**
 * APP SESSION & BLUEPRINT MODULE (Phase 8.1.2)
 * Manages deterministic examination blueprints, micro-batch sessions, durable persistence, Pause/Resume/Cancel.
 */

const AppSession = {
    activeSession: null,

    /**
     * Creates a deterministic blueprint for the requested total items and target competencies.
     */
    createBlueprint(targetCompetencies, totalExamItems, category, explicitBloomAllocations) {
        if (!Array.isArray(targetCompetencies) || targetCompetencies.length === 0) {
            throw new Error("No competencies selected for examination generation.");
        }

        const tosResult = AppLogic.calculateTOSDistribution(targetCompetencies, totalExamItems);
        if (!tosResult.isValid) throw new Error(tosResult.error);
        const counts = tosResult.counts;
        const levels = AppLogic.bloomLevels;
        const ceilings = targetCompetencies.map(comp => levels.indexOf(AppLogic.getCompetencyCeiling(comp)));
        const allocations = counts.map(() => []);
        const distributions = counts.map((count, index) =>
            AppLogic.calculateCognitiveDistribution(count, category, levels[ceilings[index]]));
        const explicit = targetCompetencies.map((comp, index) =>
            comp.bloomAllocations || explicitBloomAllocations?.[index]);

        if (explicit.some(Boolean)) {
            explicit.forEach((map, index) => {
                if (!map) throw new Error('Provide Bloom allocations for every competency or use automatic allocation.');
                for (const [level, count] of Object.entries(map)) {
                    if (!levels.includes(level) || !Number.isInteger(count) || count < 0 ||
                        (count > 0 && levels.indexOf(level) > ceilings[index])) {
                        throw new Error('Invalid Bloom allocation or competency ceiling exceeded.');
                    }
                    allocations[index].push(...Array(count).fill(level));
                }
                if (allocations[index].length !== counts[index]) throw new Error('Bloom allocations must match the competency item count.');
                const target = distributions[index];
                if (allocations[index].filter(level => levels.indexOf(level) < 3).length !== target.lots ||
                    allocations[index].filter(level => level === 'Analyzing').length !== target.analyzing ||
                    allocations[index].filter(level => level === 'Evaluating').length !== target.evaluating) {
                    throw new Error(`Explicit Bloom allocations do not match the per-competency Category ${category} target or cognitive ceiling for "${targetCompetencies[index].title}".`);
                }
            });
        } else {
            // Build each competency independently so its A/B mix and increasing
            // LOTS-to-HOTS order do not depend on the other competencies in the exam.
            distributions.forEach((distribution, index) => {
                const permittedLots = levels.slice(0, Math.min(2, ceilings[index]) + 1);
                for (let i = 0; i < distribution.lots; i++) {
                    allocations[index].push(permittedLots[i % permittedLots.length]);
                }
                allocations[index].push(...Array(distribution.analyzing).fill('Analyzing'));
                allocations[index].push(...Array(distribution.evaluating).fill('Evaluating'));
            });
        }

        const blueprintSlots = [];
        targetCompetencies.forEach((comp, compIdx) => {
            allocations[compIdx].sort((a, b) => levels.indexOf(a) - levels.indexOf(b));
            allocations[compIdx].forEach((level, slotIdx) => blueprintSlots.push({
                slotId: `slot_c${compIdx}_s${slotIdx}`,
                globalSlotIndex: blueprintSlots.length,
                competencyIndex: compIdx,
                competencyId: comp.id || null,
                competencyTitle: comp.title,
                bank: comp.bank || null,
                notes: comp.notes || '',
                hours: comp.hours || 1,
                cognitiveCeiling: levels[ceilings[compIdx]],
                slotIndexInCompetency: slotIdx,
                plannedBloomLevel: level,
                status: 'PENDING',
                repairAttempts: 0,
                repairHistory: [],
                acceptedQuestion: null
            }));
        });

        return {
            totalItems: totalExamItems,
            category: category,
            slots: blueprintSlots,
            countsByCompetency: counts
        };
    },

    /**
     * Starts or initializes a new durable generation session.
     */
    createSession(subject, targetCompetencies, totalExamItems, category, examTitle, model, thinkingLevel) {
        const blueprint = this.createBlueprint(targetCompetencies, totalExamItems, category);

        const session = {
            sessionId: `sess_${Date.now()}_${Math.floor(Math.random()*1000)}`,
            status: 'IN_PROGRESS', // IN_PROGRESS | PAUSED | COMPLETED | FAILED
            subjectName: subject.name,
            examTitle: examTitle || 'Assessment',
            category: category,
            totalRequestedItems: totalExamItems,
            lockedModel: model || 'gemini-3.5-flash-lite',
            lockedThinkingLevel: thinkingLevel || 'high',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            blueprintSlots: blueprint.slots,
            currentCompetencyIndex: 0,
            batchSize: 2, // Default 2 items per micro-batch
            retryCount: 0,
            lastError: null
        };

        this.activeSession = session;
        this.saveSession();
        return session;
    },

    saveSession() {
        if (!this.activeSession) return;
        this.activeSession.updatedAt = new Date().toISOString();
        try {
            localStorage.setItem('testmaker_active_generation_session', JSON.stringify(this.activeSession));
        } catch (e) {
            console.error('Failed to persist generation session to localStorage:', e);
        }
    },

    loadSavedSession() {
        try {
            const saved = localStorage.getItem('testmaker_active_generation_session');
            if (saved) {
                const parsed = JSON.parse(saved);
                if (parsed && parsed.status && parsed.blueprintSlots) {
                    this.activeSession = parsed;
                    return parsed;
                }
            }
        } catch (e) {}
        return null;
    },

    clearSession() {
        this.activeSession = null;
        localStorage.removeItem('testmaker_active_generation_session');
        localStorage.removeItem('generation_session_lock');
    },

    pauseSession() {
        if (this.activeSession) {
            this.activeSession.status = 'PAUSED';
            this.saveSession();
        }
    },

    resumeSession() {
        if (this.activeSession) {
            this.activeSession.status = 'IN_PROGRESS';
            this.saveSession();
        }
    },

    /**
     * Validates a returned micro-batch of generated question items.
     */
    validateBatchResponse(parsedData, targetSlots) {
        const questions = AppLogic.getQuestions({ questions: parsedData });
        if (!Array.isArray(questions) || questions.length === 0) {
            return { isValid: false, error: 'AI response contained no question items.' };
        }

        const validQuestions = [];
        const validatedSlots = [];

        for (let i = 0; i < Math.min(questions.length, targetSlots.length); i++) {
            const q = questions[i];
            const slot = targetSlots[i];
            const val = this.validateGeneratedSlot(slot, q);
            if (val.isValid) {
                validQuestions.push(val.question);
                validatedSlots.push(slot);
            } else {
                return { isValid: false, error: `Item ${i+1} validation failed: ${val.error}` };
            }
        }

        return { isValid: true, questions: validQuestions, targetSlots: validatedSlots };
    },

    /**
     * Pre-acceptance Generation Gate: Validates a single generated slot question against its authoritative blueprint.
     */
    validateGeneratedSlot(slot, question) {
        if (!slot || !question) return { isValid: false, error: "Missing slot or question data." };

        // 1. Strict Structural Enforcement for New Generated Questions
        if (typeof question.stimulus !== 'string' || question.stimulus.trim() === '') {
            return { isValid: false, error: "New generated item is missing its separate educational stimulus." };
        }
        if (typeof question.stem !== 'string' || question.stem.trim() === '') {
            return { isValid: false, error: "New generated item is missing its separate question stem." };
        }

        // Schema Validation via AppLogic.validateQuestion
        const schemaVal = AppLogic.validateQuestion(question);
        if (!schemaVal.isValid) return schemaVal;

        // 3. Authoritative Competency & Bloom Enforcement
        question.competencyIndex = slot.competencyIndex;
        question.competencyTitle = slot.competencyTitle;
        question.plannedBloomLevel = slot.plannedBloomLevel;
        question.slotId = slot.slotId;

        // Ensure stable option IDs
        if (!Array.isArray(question.option_ids) || question.option_ids.length !== 4) {
            question.option_ids = ['opt_0', 'opt_1', 'opt_2', 'opt_3'];
        }

        return { isValid: true, question };
    },

    /**
     * Commits accepted batch items atomically to session blueprint slots.
     */
    commitAcceptedBatch(targetSlots, acceptedQuestions) {
        if (!this.activeSession) return;

        targetSlots.forEach((slot, idx) => {
            const q = acceptedQuestions[idx];
            // Ensure cognitive level matches slot
            if (slot.plannedBloomLevel) {
                q.cognitive_level = slot.plannedBloomLevel;
            }

            const sessionSlot = this.activeSession.blueprintSlots.find(s => s.slotId === slot.slotId);
            if (sessionSlot) {
                sessionSlot.status = 'ACCEPTED';
                sessionSlot.acceptedQuestion = q;
            }
        });

        this.activeSession.retryCount = 0;
        this.activeSession.lastError = null;

        // Check if all slots are completed
        const pendingCount = this.activeSession.blueprintSlots.filter(s => s.status !== 'ACCEPTED').length;
        if (pendingCount === 0) {
            this.activeSession.status = 'COMPLETED';
        }

        this.saveSession();
    },

    /**
     * Performs safe answer key correction for items where blind solver & rationale agree and stem is valid.
     */
    performSafeKeyCorrections(session, itemReports) {
        if (!session || !Array.isArray(session.blueprintSlots) || !Array.isArray(itemReports)) return 0;

        let correctedCount = 0;
        itemReports.forEach(report => {
            if (!report.answerKeyDiscrepancy) return;

            const slot = session.blueprintSlots.find(s => s.slotId === report.slotId || s.slotId === report.itemId);
            if (!slot || !slot.acceptedQuestion) return;

            const q = slot.acceptedQuestion;
            const blindSolvedIndex = Number.isInteger(report.solvedIndex)
                ? report.solvedIndex
                : report.independentBestAnswerIndex;
            const hasValidSolvedIndex = Number.isInteger(blindSolvedIndex) && blindSolvedIndex >= 0 && blindSolvedIndex <= 3;
            const noFormatError = Array.isArray(q.options) && q.options.length === 4 &&
                new Set(q.options.map(o => (o || '').trim().toLowerCase())).size === 4;
            const bloomMatches = report.cognitiveLevelMismatch !== true &&
                (report.actualCognitiveLevel
                    ? report.actualCognitiveLevel === slot.plannedBloomLevel
                    : report.independentlyAssessedCognitiveLevel === slot.plannedBloomLevel);
            const oneDefensibleAnswer = report.uniquenessStatus === 'UNIQUE_CORRECT' &&
                (!Array.isArray(report.defensibleIndices) || report.defensibleIndices.length === 1);
            const noOtherHardDefect = !report.answerLeakage && !report.rationaleContradiction &&
                !report.rationaleMappingError && report.instructionalCoverage !== false &&
                report.competencyAlignment !== false;

            if (!hasValidSolvedIndex || !noFormatError || !bloomMatches ||
                !oneDefensibleAnswer || !noOtherHardDefect || blindSolvedIndex === q.answer_index) return;

            const oldIdx = q.answer_index;
            q.answer_index = blindSolvedIndex;
            if (q.rationale_details && Array.isArray(q.option_ids)) {
                q.rationale_details.correct_option_id = q.option_ids[blindSolvedIndex];
            }

            slot.actionStatus = "KEY_CORRECTED";
            slot.repairHistory.push({
                attemptNumber: slot.repairAttempts,
                action: "SAFE_KEY_CORRECTED",
                oldAnswerIndex: oldIdx,
                newAnswerIndex: blindSolvedIndex,
                timestamp: new Date().toISOString()
            });

            report.answerKeyDiscrepancy = false;
            report.autoRepairEligible = false;
            report.finalStatus = 'KEEP';
            report.normalizedStatus = 'KEEP';
            report.decision = "PASS";
            report.actionTaken = "SAFE_KEY_CORRECTED";
            correctedCount++;
        });

        this.saveSession();
        return correctedCount;
    },

    /**
     * Filters pending slots that require targeted replacement generation (repairAttempts < 2).
     */
    getPendingReplacementSlots(session, itemReports) {
        if (!session || !Array.isArray(session.blueprintSlots) || !Array.isArray(itemReports)) return [];

        const pendingSlots = [];
        itemReports.forEach(report => {
            if (AppLogic.isAutoRepairEligible(report)) {
                const slot = session.blueprintSlots.find(s => s.slotId === report.slotId || s.slotId === report.itemId);
                if (slot && (slot.repairAttempts || 0) < 2) {
                    slot.rejectionFinding = report.issues ? report.issues.join(' | ') : "Failed quality review.";
                    pendingSlots.push(slot);
                } else if (slot && (slot.repairAttempts || 0) >= 2) {
                    slot.status = 'TEACHER_REVIEW';
                    slot.actionStatus = 'TEACHER_REVIEW_ESCALATED';
                }
            }
        });

        return pendingSlots;
    },

    /**
     * Commits user-selected regenerations only when the candidate passes the existing review.
     * Rejected candidates are recorded while the original accepted question remains active.
     */
    commitUserSelectedRegenerationBatch(targetSlots, replacementQuestions, reviewerReports = []) {
        if (!this.activeSession) return [];
        const acceptedSlotIds = [];

        targetSlots.forEach((slot, idx) => {
            const newQuestion = replacementQuestions[idx];
            const sessionSlot = this.activeSession.blueprintSlots.find(item => item.slotId === slot.slotId);
            if (!sessionSlot || !newQuestion) return;

            const report = reviewerReports.find(item => item.itemId === slot.slotId || item.slotId === slot.slotId) || {};
            const accepted = report.decision === 'KEEP' &&
                report.answerKeyDiscrepancy !== true &&
                report.cognitiveLevelMismatch !== true &&
                report.rationaleContradiction !== true &&
                report.answerLeakage !== true &&
                report.instructionalCoverage !== false &&
                report.competencyAlignment !== false;
            sessionSlot.manualRegenerationAttempts = (sessionSlot.manualRegenerationAttempts || 0) + 1;
            sessionSlot.repairHistory = Array.isArray(sessionSlot.repairHistory) ? sessionSlot.repairHistory : [];
            sessionSlot.repairHistory.push({
                attemptNumber: sessionSlot.manualRegenerationAttempts,
                action: accepted ? 'USER_REGENERATION_ACCEPTED' : 'USER_REGENERATION_REJECTED',
                candidateQuestion: JSON.parse(JSON.stringify(newQuestion)),
                reviewDecision: report.decision || 'UNREVIEWED',
                issues: report.issues || [],
                timestamp: new Date().toISOString()
            });

            if (accepted) {
                newQuestion.cognitive_level = sessionSlot.plannedBloomLevel;
                newQuestion.slotId = sessionSlot.slotId;
                sessionSlot.acceptedQuestion = newQuestion;
                sessionSlot.status = 'ACCEPTED';
                sessionSlot.actionStatus = 'USER_REGENERATION_ACCEPTED';
                acceptedSlotIds.push(sessionSlot.slotId);
            } else {
                sessionSlot.actionStatus = 'USER_REGENERATION_REJECTED';
                sessionSlot.lastRegenerationFinding = report.issues || [];
            }
        });

        this.saveSession();
        return acceptedSlotIds;
    },

    /**
     * Commits replacement candidates and updates repair attempts and slot statuses.
     */
    commitReplacementBatch(targetSlots, replacementQuestions, reviewerReports = []) {
        if (!this.activeSession) return;

        targetSlots.forEach((slot, idx) => {
            const newQ = replacementQuestions[idx];
            const sessionSlot = this.activeSession.blueprintSlots.find(s => s.slotId === slot.slotId);
            if (!sessionSlot || !newQ) return;

            sessionSlot.repairAttempts = (sessionSlot.repairAttempts || 0) + 1;
            const report = reviewerReports.find(r => r.itemId === slot.slotId || r.slotId === slot.slotId) || {};

            sessionSlot.repairHistory.push({
                attemptNumber: sessionSlot.repairAttempts,
                candidateQuestion: JSON.parse(JSON.stringify(newQ)),
                reviewDecision: report.decision || "PENDING",
                issues: report.issues || [],
                timestamp: new Date().toISOString()
            });

            if (report.decision === 'PASS' || report.decision === 'KEEP' || report.decision === 'WARNING' || !report.decision) {
                sessionSlot.status = 'ACCEPTED';
                sessionSlot.acceptedQuestion = newQ;
                sessionSlot.actionStatus = 'REPLACEMENT_ACCEPTED';
            } else if (sessionSlot.repairAttempts >= 2) {
                sessionSlot.status = 'TEACHER_REVIEW';
                sessionSlot.acceptedQuestion = newQ; // Retain latest candidate for teacher review
                sessionSlot.actionStatus = 'TEACHER_REVIEW_ESCALATED';
            } else {
                sessionSlot.status = 'PENDING_REPLACEMENT';
            }
        });

        this.saveSession();
    },

    getCompetencyGroupingKey(slot) {
        if (Number.isInteger(slot.competencyIndex)) return `index:${slot.competencyIndex}`;
        if (slot.competencyId !== undefined && slot.competencyId !== null) return `id:${slot.competencyId}`;
        return `title:${slot.competencyTitle || ''}`;
    },

    /**
     * Assembles final assessment combining PASS, WARNING, Key-Corrected, Replacements, and Escalated Teacher-Review slots.
     */
    finalizeAssessmentAssembly(session) {
        const targetSession = session || this.activeSession;
        if (!targetSession || !Array.isArray(targetSession.blueprintSlots)) return null;

        const slots = targetSession.blueprintSlots;
        const compMap = new Map();

        slots.forEach(slot => {
            const groupKey = this.getCompetencyGroupingKey(slot);
            if (!compMap.has(groupKey)) {
                compMap.set(groupKey, {
                    competency: slot.competencyTitle,
                    competencyId: slot.competencyId || null,
                    competencyIndex: slot.competencyIndex,
                    bank: slot.bank || null,
                    notes: slot.notes,
                    hours: slot.hours,
                    questions: []
                });
            }
            const q = slot.acceptedQuestion || {
                question: `[SLOT UNRESOLVED - TEACHER REVIEW REQUIRED] ${slot.slotId}`,
                options: ["Option A", "Option B", "Option C", "Option D"],
                answer_index: 0,
                cognitive_level: slot.plannedBloomLevel,
                rationale: "Unresolved slot requiring teacher review."
            };
            q.slotId = slot.slotId;
            q.slotStatus = slot.status;
            q.actionStatus = slot.actionStatus || slot.status;
            compMap.get(groupKey).questions.push(q);
        });

        return Array.from(compMap.values());
    },

    /**
     * Assembles final examination results array once all blueprint slots are ACCEPTED.
     */
    assembleFinalResults() {
        if (!this.activeSession) return null;

        const slots = this.activeSession.blueprintSlots;
        const pending = slots.filter(s => s.status !== 'ACCEPTED');
        if (pending.length > 0) {
            throw new Error(`Cannot assemble incomplete examination. ${pending.length} slots remain unfinished.`);
        }

        // Group slots by competency identity while preserving blueprint order.
        const compMap = new Map();
        slots.forEach(slot => {
            const groupKey = this.getCompetencyGroupingKey(slot);
            if (!compMap.has(groupKey)) {
                compMap.set(groupKey, {
                    competency: slot.competencyTitle,
                    competencyId: slot.competencyId || null,
                    competencyIndex: slot.competencyIndex,
                    bank: slot.bank || null,
                    notes: slot.notes,
                    hours: slot.hours,
                    questions: []
                });
            }
            compMap.get(groupKey).questions.push(slot.acceptedQuestion);
        });

        const results = Array.from(compMap.values()).map(compGroup => ({
            competency: compGroup.competency,
            competencyId: compGroup.competencyId,
            competencyIndex: compGroup.competencyIndex,
            bank: compGroup.bank,
            notes: compGroup.notes,
            hours: compGroup.hours,
            questions: compGroup.questions,
            category: this.activeSession.category,
            subjectName: this.activeSession.subjectName,
            examTitle: this.activeSession.examTitle,
            requestedModel: this.activeSession.lockedModel,
            generatingModel: this.activeSession.lockedModel,
            thinkingLevel: this.activeSession.lockedThinkingLevel,
            generatedAt: new Date().toISOString(),
            assessmentStatus: 'Complete',
            totalRequested: this.activeSession.totalRequestedItems,
            totalActual: slots.length
        }));

        // Whole-examination A/B/C/D correct answer position balancing across ALL questions
        AppLogic.balanceAssessmentAnswers(results);

        return results;
    }
};
