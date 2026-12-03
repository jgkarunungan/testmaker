/**
 * APP LOGIC ENGINE - Handles TOS Calculations, Exports, and History
 */

const AppLogic = {
    bloomLevels: ['Remembering', 'Understanding', 'Applying', 'Analyzing', 'Evaluating'],

    curriculumModels: {
        trimester: {
            label: 'Three terms', grade: 'Grade 11',
            periods: [
                { key: 'T1', label: 'Term 1', exam: 'Term Examination' },
                { key: 'T2', label: 'Term 2', exam: 'Term Examination' },
                { key: 'T3', label: 'Term 3', exam: 'Term Examination' }
            ]
        },
        'semester-quarterly': {
            label: 'Two semesters / Four quarters', grade: 'Grade 12',
            periods: [
                { key: 'Q1', label: '1st Semester — Midterm (Q1)', exam: 'Midterm Examination' },
                { key: 'Q2', label: '1st Semester — Final (Q2)', exam: 'Final Examination' },
                { key: 'Q3', label: '2nd Semester — Midterm (Q3)', exam: 'Midterm Examination' },
                { key: 'Q4', label: '2nd Semester — Final (Q4)', exam: 'Final Examination' }
            ]
        }
    },

    getCurriculum(subject) {
        // Older subjects retain their original three-term structure, regardless of grade text.
        return this.curriculumModels[subject?.curriculumModel] || this.curriculumModels.trimester;
    },

    getAcademicPeriods(subject) {
        return this.getCurriculum(subject).periods;
    },

    getPeriodLabel(subject, key) {
        return this.getAcademicPeriods(subject).find(period => period.key === key)?.label || key;
    },

    getPeriodExamLabel(subject, key) {
        return this.getAcademicPeriods(subject).find(period => period.key === key)?.exam || 'Term Examination';
    },

    estimateInitialRequests(slots) {
        const generationGroups = new Map();
        const reviewGroups = new Map();
        slots.forEach(slot => {
            const key = slot.competencyIndex + ':' + slot.plannedBloomLevel;
            generationGroups.set(key, (generationGroups.get(key) || 0) + 1);
            const reviewKey = slot.competencyIndex;
            reviewGroups.set(reviewKey, (reviewGroups.get(reviewKey) || 0) + 1);
        });
        const generation = [...generationGroups.values()].reduce((sum, count) => sum + Math.ceil(count / 6), 0);
        const review = [...reviewGroups.values()].reduce((sum, count) => sum + Math.ceil(count / 10), 0);
        return { generation, review, total: generation + review };
    },

    getCompetencyCeiling(comp) {
        const explicit = comp.cognitiveCeiling || comp.identified_competency_level;
        if (this.bloomLevels.includes(explicit)) return explicit;
        const title = (comp.title || '').trim().toLowerCase();
        const rules = [
            ['Evaluating', /^(evaluate|assess|critique|justify|judge|defend|suriin at tasahin|natataya|napangangatwiranan|naipagtatanggol|nahuhusgahan|nakapagpapasya|nabibigyang[- ]katwiran)\b/],
            ['Analyzing', /^(analy[sz]e|differentiate|distinguish|compare|contrast|examine|nasusuri|naihahambing|napaghahambing|naipaghahambing)\b/],
            ['Applying', /^(apply|solve|demonstrate|use|perform|implement|compute|calculate|nailalapat|naiaangkop|nagagamit|naisasagawa|naipamamalas)\b/],
            ['Understanding', /^(explain|describe|interpret|summari[sz]e|classify|understand|realize|recognize|naipaliliwanag|naipapaliwanag|nailalarawan|nauunawaan|naikakategorya)\b/],
            ['Remembering', /^(identify|list|name|recall|state|define|enumerate|natutukoy|naibibigay|naitatala|naisasalaysay|naaalala|nabibigyang.kahulugan)\b/]
        ];
        return rules.find(([, pattern]) => pattern.test(title))?.[0] || 'Understanding';
    },

    validateBlueprintQuestion(question, slot) {
        const validation = this.validateQuestion(question);
        if (!validation.isValid) return validation;
        if (question.cognitive_level !== slot.plannedBloomLevel) {
            return { isValid: false, error: `Expected ${slot.plannedBloomLevel}, received ${question.cognitive_level}.` };
        }
        if (this.bloomLevels.indexOf(question.cognitive_level) >
            this.bloomLevels.indexOf(slot.cognitiveCeiling || 'Evaluating')) {
            return { isValid: false, error: 'Competency cognitive ceiling exceeded.' };
        }
        return { isValid: true };
    },

    // Keep automated repair focused on defects that affect correctness, scope, or the assigned Bloom operation.
    isAutoRepairEligible(report) {
        if (!report || report.requiresTeacherReview === true) return false;
        if (typeof report.autoRepairEligible === 'boolean') return report.autoRepairEligible;

        const status = report.finalStatus || report.decision || report.normalizedStatus;
        if (status === 'REPLACE') return true;

        return status === 'IMPROVE' && (
            report.cognitiveLevelMismatch === true ||
            report.answerKeyDiscrepancy === true ||
            report.answerLeakage === true ||
            report.rationaleContradiction === true ||
            report.rationaleMappingError === true ||
            report.instructionalCoverage === false ||
            report.competencyAlignment === false ||
            report.hasFormatFailure === true ||
            report.uniquenessStatus === 'MULTIPLE_CORRECT' ||
            (Array.isArray(report.defensibleIndices) && report.defensibleIndices.length !== 1)
        );
    },

    requiresTeacherReview(report) {
        if (!report) return false;
        if (report.requiresTeacherReview === true) return true;
        const status = report.finalStatus || report.normalizedStatus;
        return ['TEACHER_REVIEW', 'UNASSESSED', 'UNREVIEWED', 'INCOMPLETE_REVIEW'].includes(status);
    },

    // Keep cards, coverage previews, and both generation paths on the same scope.
    getAssessmentCompetencies(subject, termKey, target, coverageOverride) {
        const termComps = (subject?.competencies || []).filter(c => (c.term || 'T1') === termKey);
        const sources = coverageOverride || subject?.termExamSources?.[termKey]
            || { includeS1: true, includeS2: true, includeAdditional: true, includeUnassigned: true };
        const inSummative = (comp, bank) => comp.bank
            ? comp.bank === bank
            : !!comp[bank === 'S1' ? 'targetS1' : 'targetS2'];

        const selected = termComps.filter(comp => {
            if (target === 'S1' || target === 'S2') return inSummative(comp, target);
            if (target !== 'TERM') return false;
            const unassigned = comp.bank === 'UNASSIGNED'
                || (!comp.bank && !comp.targetS1 && !comp.targetS2);
            return (sources.includeS1 && inSummative(comp, 'S1'))
                || (sources.includeS2 && inSummative(comp, 'S2'))
                || (sources.includeAdditional && ['ADDITIONAL', 'TERM'].includes(comp.bank))
                || (sources.includeUnassigned && unassigned);
        });
        const bankOrder = comp => inSummative(comp, 'S1') ? 0 : inSummative(comp, 'S2') ? 1
            : ['ADDITIONAL', 'TERM'].includes(comp.bank) ? 2 : 3;
        return target === 'TERM' ? selected.sort((a, b) => bankOrder(a) - bankOrder(b)) : selected;
    },

    /**
     * Calculates proportional item distribution across competencies using the
     * Largest Remainder Method (Hamilton/Hare-Niemeyer Method).
     * Guarantees that sum(counts) === totalExamItems exactly.
     * @param {Array} targetCompetencies Array of competency objects (with .hours)
     * @param {number} totalExamItems Total requested questions (integer >= 0)
     * @returns {Array<number>} Integer item allocations matching targetCompetencies ordering
     */
    /**
     * Calculates proportional item distribution across competencies using the
     * Largest Remainder Method (Hamilton/Hare-Niemeyer Method).
     * Guarantees that sum(counts) === totalExamItems exactly when totalHours > 0.
     * Rejects allocations where total hours = 0 or hours input is negative/invalid.
     * Exact remainder ties are resolved deterministically using higher teaching hours first, then earlier TOS index.
     * @param {Array} targetCompetencies Array of competency objects (with .hours)
     * @param {number} totalExamItems Total requested questions (integer >= 1)
     * @returns {Object} { isValid: boolean, error?: string, counts?: Array<number>, totalHours?: number }
     */
    calculateTOSDistribution(targetCompetencies, totalExamItems) {
        if (!Array.isArray(targetCompetencies) || targetCompetencies.length === 0) {
            return { isValid: false, error: "No competencies selected for target test.", counts: [] };
        }

        const N = parseInt(totalExamItems, 10);
        if (isNaN(N) || N <= 0) {
            return { isValid: false, error: "Please enter a valid positive number for Total Items.", counts: [] };
        }

        const C = targetCompetencies.length;
        if (N < C) {
            return {
                isValid: false,
                error: `At least ${C} items are required to include every selected competency. Increase Total Items to ${C} or more.`,
                counts: []
            };
        }

        // Validate teaching hours strictly for missing, nonnumeric, or negative inputs
        for (let i = 0; i < C; i++) {
            const comp = targetCompetencies[i];
            const rawHours = comp.hours;
            
            if (rawHours === undefined || rawHours === null || String(rawHours).trim() === '') {
                return { 
                    isValid: false, 
                    error: `Competency "${comp.title || 'Untitled'}" is missing teaching hours. Please enter valid positive numbers.`,
                    counts: [] 
                };
            }

            const parsed = parseFloat(rawHours);
            if (isNaN(parsed) || parsed < 0) {
                return { 
                    isValid: false, 
                    error: `Competency "${comp.title || 'Untitled'}" has invalid or negative teaching hours (${rawHours}). Please enter valid non-negative numbers.`,
                    counts: [] 
                };
            }
        }

        const hoursList = targetCompetencies.map(c => parseFloat(c.hours));
        const totalHours = hoursList.reduce((sum, h) => sum + h, 0);

        // Reject allocation if all eligible teaching hours sum to zero
        if (totalHours === 0) {
            return { 
                isValid: false, 
                error: "Total teaching hours for selected competencies is 0. Please enter valid positive teaching hours before generating.",
                counts: [] 
            };
        }

        // Standard Largest Remainder Method
        const rawAllocations = hoursList.map(h => (h / totalHours) * N);
        const floors = rawAllocations.map(raw => Math.floor(raw));
        const remainders = rawAllocations.map((raw, idx) => raw - floors[idx]);

        let allocatedSum = floors.reduce((s, val) => s + val, 0);
        let unallocated = N - allocatedSum;

        // Rank by remainder descending; deterministic tie-breaking: higher hours, then earlier index
        const rankedIndices = Array.from({ length: C }, (_, i) => i)
            .sort((a, b) => {
                if (Math.abs(remainders[b] - remainders[a]) > 1e-9) {
                    return remainders[b] - remainders[a];
                }
                if (Math.abs(hoursList[b] - hoursList[a]) > 1e-9) {
                    return hoursList[b] - hoursList[a];
                }
                return a - b; // Deterministic TOS list order tie-breaker
            });

        for (let k = 0; k < unallocated; k++) {
            floors[rankedIndices[k]] += 1;
        }

        // Every selected competency must receive an item so the generated exam and TOS
        // cannot silently omit a competency with a small weighted share.
        const zeroAllocationIndices = floors
            .map((count, index) => count === 0 ? index : -1)
            .filter(index => index >= 0);
        zeroAllocationIndices.forEach(index => {
            floors[index] = 1;
            const donorIndices = Array.from({ length: C }, (_, candidateIndex) => candidateIndex)
                .filter(candidateIndex => candidateIndex !== index && floors[candidateIndex] > 1)
                .sort((a, b) => {
                    const overageA = floors[a] - rawAllocations[a];
                    const overageB = floors[b] - rawAllocations[b];
                    if (Math.abs(overageB - overageA) > 1e-9) return overageB - overageA;
                    if (Math.abs(hoursList[b] - hoursList[a]) > 1e-9) return hoursList[b] - hoursList[a];
                    return b - a;
                });
            floors[donorIndices[0]] -= 1;
        });

        return { isValid: true, counts: floors, totalHours: totalHours };
    },

    /**
     * Calculates the category cognitive mix for one competency using deterministic
     * largest-remainder rounding. If the competency ceiling excludes a higher band,
     * its weight is redistributed proportionally across the permitted bands.
     * @param {number} itemCount Number of items allocated to this competency
     * @param {string} category 'A' (60/30/10) or 'B' (70/20/10)
     * @param {string} ceiling Highest permitted Bloom level for this competency
     * @returns {Object} { lots, analyzing, evaluating } summing to itemCount
     */
    calculateCognitiveDistribution(itemCount, category, ceiling = 'Evaluating') {
        const N = Math.max(0, parseInt(itemCount, 10) || 0);
        if (N === 0) return { lots: 0, analyzing: 0, evaluating: 0 };

        const weights = category === 'B'
            ? [0.70, 0.20, 0.10]
            : [0.60, 0.30, 0.10];
        const ceilingIndex = this.bloomLevels.indexOf(ceiling);
        const permitted = [true, ceilingIndex >= this.bloomLevels.indexOf('Analyzing'),
            ceilingIndex >= this.bloomLevels.indexOf('Evaluating')];
        const permittedWeight = weights.reduce((sum, weight, index) => sum + (permitted[index] ? weight : 0), 0);
        const raw = weights.map((weight, index) => permitted[index] ? (weight / permittedWeight) * N : 0);
        const counts = raw.map(value => Math.floor(value));
        const remainders = raw.map((value, index) => permitted[index] ? value - counts[index] : -1);
        let remaining = N - counts.reduce((sum, count) => sum + count, 0);
        const ranked = [0, 1, 2].sort((a, b) => remainders[b] - remainders[a] || a - b);
        for (const index of ranked) {
            if (remaining <= 0) break;
            if (permitted[index]) {
                counts[index]++;
                remaining--;
            }
        }
        return { lots: counts[0], analyzing: counts[1], evaluating: counts[2] };
    },

    // JSON object property order is not part of competency identity. Array order is.
    canonicalJson(value) {
        return JSON.stringify(value, (_, node) => {
            if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
            return Object.fromEntries(Object.keys(node).sort().map(key => [key, node[key]]));
        });
    },

    // Historical exams remain readable; new exams carry the original selected roster.
    validateAssessmentCoverage(results) {
        if (!Array.isArray(results) || !results.length) throw new Error('No assessment results are available.');
        const hasRoster = results.some(result => result.assessmentId || result.assessmentRoster);
        if (!hasRoster) return { verified: false };
        const roster = results[0].assessmentRoster;
        if (!Array.isArray(roster) || !roster.length || results.length !== roster.length) {
            throw new Error('Competency coverage is incomplete: the exam must contain one group for each selected competency.');
        }
        const manifest = this.canonicalJson(roster);
        const seenIds = new Set();
        const seenSlots = new Set();
        let itemCount = 0;
        roster.forEach((entry, index) => {
            const result = results[index];
            if (entry.competencyIndex !== index || !entry.competencyId || seenIds.has(entry.competencyId) ||
                !Number.isInteger(entry.plannedItems) || entry.plannedItems < 1 ||
                this.canonicalJson(result.assessmentRoster) !== manifest ||
                !result.assessmentId || result.assessmentId !== results[0].assessmentId ||
                result.subjectId !== results[0].subjectId || result.schoolYearId !== results[0].schoolYearId ||
                this.canonicalJson(result.assessmentScope) !== this.canonicalJson(results[0].assessmentScope) ||
                result.competencyId !== entry.competencyId || result.competencyIndex !== index ||
                result.competency !== entry.competencyTitle || result.bank !== entry.bank ||
                result.term !== entry.term || result.hours !== entry.hours || result.plannedItems !== entry.plannedItems) {
                const fields = ['competencyId', 'competencyIndex', 'bank', 'term', 'hours', 'plannedItems']
                    .filter(field => result[field] !== entry[field]);
                if (result.competency !== entry.competencyTitle) fields.push('competency title');
                if (this.canonicalJson(result.assessmentRoster) !== manifest) fields.push('roster metadata');
                if (this.canonicalJson(result.assessmentScope) !== this.canonicalJson(results[0].assessmentScope))
                    fields.push('assessment scope');
                if (result.assessmentId !== results[0].assessmentId) fields.push('assessment ID');
                if (result.subjectId !== results[0].subjectId || result.schoolYearId !== results[0].schoolYearId)
                    fields.push('subject or school year');
                throw new Error('A competency group has been merged, duplicated, reordered, or relabelled. ' +
                    'The exam was preserved for investigation. Group ' + (index + 1) +
                    ': check ' + (fields.join(', ') || 'roster identity and allocation') + '.');
            }
            seenIds.add(entry.competencyId);
            const questions = this.getQuestions(result);
            if (questions.length !== entry.plannedItems) {
                throw new Error('The item count for competency "' + entry.competencyTitle + '" does not match its original allocation.');
            }
            questions.forEach(question => {
                if (!question.slotId || seenSlots.has(question.slotId) ||
                    question.competencyId !== entry.competencyId || question.competencyIndex !== index ||
                    question.competencyTitle !== entry.competencyTitle || question.bank !== entry.bank || question.term !== entry.term) {
                    throw new Error('A question is duplicated or assigned to the wrong competency.');
                }
                seenSlots.add(question.slotId);
                itemCount++;
            });
        });
        return { verified: true, competencyCount: roster.length, itemCount };
    },

    generateTOSCSV(results, subjectName, category) {
        this.validateAssessmentCoverage(results);
        const totalHours = results.reduce((sum, res) => sum + (parseFloat(res.hours) || 0), 0);
        const status = results[0]?.assessmentStatus || 'Complete';
        const totalRequested = results[0]?.totalRequested;
        const totalActual = results[0]?.totalActual !== undefined 
            ? results[0].totalActual 
            : results.reduce((sum, res) => sum + AppLogic.getQuestions(res).length, 0);

        let csv = `Table of Specifications (TOS) - ${subjectName}\n`;
        csv += `Category: ${category}\n`;
        csv += `Assessment Status: ${status} (Generated: ${totalActual}${totalRequested ? ` / Planned: ${totalRequested}` : ''})\n\n`;
        csv += `Most Essential Learning Competencies,Time Spent (Days),Weight of Time Spent (%),No. of Items Planned,No. of Items Generated,Test Placement,Remembering,Understanding,Applying,Analyzing,Evaluating,Total Generated Items\n`;

        let globalCounter = 1;
        results.forEach(res => {
            const qs = AppLogic.getQuestions(res);
            const hours = parseFloat(res.hours) || 0;
            const weight = totalHours > 0 ? ((hours / totalHours) * 100).toFixed(2) : 0;
            const plannedCount = res.plannedItems !== undefined ? res.plannedItems : qs.length;

            const itemsByLevel = { 'Remembering': [], 'Understanding': [], 'Applying': [], 'Analyzing': [], 'Evaluating': [] };

            const startRange = globalCounter;
            qs.forEach(q => {
                const level = q.cognitive_level || 'Remembering';
                if (itemsByLevel[level]) itemsByLevel[level].push(globalCounter);
                globalCounter++;
            });
            const endRange = globalCounter - 1;
            const placement = qs.length > 0 ? (startRange === endRange ? `${startRange}` : `${startRange}-${endRange}`) : '-';

            csv += `"${res.competency}",`;
            csv += `${hours},`;
            csv += `${weight}%,`;
            csv += `${plannedCount},`;
            csv += `${qs.length},`;
            csv += `"${placement}",`;
            csv += `"${itemsByLevel['Remembering'].join(', ')}",`;
            csv += `"${itemsByLevel['Understanding'].join(', ')}",`;
            csv += `"${itemsByLevel['Applying'].join(', ')}",`;
            csv += `"${itemsByLevel['Analyzing'].join(', ')}",`;
            csv += `"${itemsByLevel['Evaluating'].join(', ')}",`;
            csv += `${qs.length}\n`;
        });

        // Add Total Row
        const totalPlanned = results.reduce((sum, res) => sum + (res.plannedItems !== undefined ? res.plannedItems : AppLogic.getQuestions(res).length), 0);
        csv += `TOTAL,${totalHours},100%,${totalPlanned},${totalActual},,,,,,,${totalActual}\n`;

        return csv;
    },

    // Old workspace exports and cloud history may retain full-assessment envelopes.
    // Unwrap containers only; never reconstruct competency identity or alter questions.
    getAssessmentResults(value) {
        let results = value;
        for (let depth = 0; depth < 8 && results && !Array.isArray(results); depth++) {
            if (typeof results === 'string') {
                try { results = JSON.parse(results); } catch { break; }
            } else if (typeof results === 'object' && Object.hasOwn(results, 'data')) {
                results = results.data;
            } else break;
        }
        return results;
    },

    normalizeHistoryRecord(item) {
        if (!item || typeof item !== 'object') return item;
        const data = this.getAssessmentResults(item.data);
        return data === item.data ? item : { ...item, data };
    },

    getQuestions(res) {
        if (Array.isArray(res.questions)) return res.questions;
        if (typeof res.questions === 'object' && res.questions !== null) {
            if (Array.isArray(res.questions.questions)) return res.questions.questions;
            const arrayKey = Object.keys(res.questions).find(key => Array.isArray(res.questions[key]));
            return arrayKey ? res.questions[arrayKey] : [];
        }
        return [];
    },

    addToHistory(results, category) {
        if (typeof window !== 'undefined' && typeof window.addToHistory === 'function') {
            window.addToHistory(results, category);
            return;
        }
        const currentSubject = AppState.getCurrentSubject();
        const historyItem = {
            id: Date.now(),
            subjectName: currentSubject ? currentSubject.name : 'Unknown',
            timestamp: new Date().toLocaleString(),
            category: category || (results[0]?.category || 'A'),
            data: results
        };
        const hist = AppState.state.history || [];
        hist.unshift(historyItem);
        if (hist.length > 20) hist.pop();
        AppState.save();
    },

    downloadJSON(data, subjectName) {
        if (!data) return;
        const category = data[0]?.category || 'A';
        const storageKey = `vcount_${subjectName}_${category}`;
        let version = parseInt(localStorage.getItem(storageKey) || "1");

        const modelId = data[0]?.generatingModel || data[0]?.requestedModel || 'Model';
        let modelShort = 'Model';
        if (modelId.includes('gemma-4')) modelShort = 'Gemma4';
        else if (modelId.includes('gemini-3.5') || modelId.includes('3.5-flash-lite')) modelShort = 'Gemini35Lite';
        else if (modelId.includes('flash-lite-latest')) modelShort = 'GeminiFlashLiteLatest';
        else modelShort = modelId.replace(/[^a-zA-Z0-9]/g, '');

        const itemCount = data.reduce((sum, res) => sum + AppLogic.getQuestions(res).length, 0);
        const filename = `TestMaker_${modelShort}_${itemCount}_Items.json`;
        localStorage.setItem(storageKey, (version + 1).toString());

        const bundle = {
            exportType: "full_assessment",
            subject: subjectName,
            category: category,
            generatedAt: data[0]?.generatedAt || new Date().toISOString(),
            requestedModel: data[0]?.requestedModel || null,
            generatingModel: data[0]?.generatingModel || null,
            thinkingLevel: data[0]?.thinkingLevel || null,
            itemCount: itemCount,
            data: data
        };

        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    },

    /**
     * Gets the stem text of a question item, supporting both structured (q.stem) and legacy (q.question) items.
     */
    getItemStem(q) {
        if (!q || typeof q !== 'object') return '';
        if (typeof q.stem === 'string' && q.stem.trim().length > 0) return q.stem.trim();
        if (typeof q.question === 'string' && q.question.trim().length > 0) return q.question.trim();
        return '';
    },

    /**
     * Gets the stimulus text of a question item, if present.
     */
    getItemStimulus(q) {
        if (!q || typeof q !== 'object') return '';
        if (typeof q.stimulus === 'string' && q.stimulus.trim().length > 0) return q.stimulus.trim();
        return '';
    },

    /**
     * Parses JSON returned by an AI model, escaping raw control characters that
     * appear inside quoted string values while preserving the rest of the response.
     */
    parseAIJsonResponse(text) {
        const source = String(text || '').trim();
        try {
            return JSON.parse(source);
        } catch (originalError) {
            let sanitized = '';
            let inString = false;
            let escaped = false;
            const slash = String.fromCharCode(92);

            for (const char of source) {
                const code = char.charCodeAt(0);

                if (!inString) {
                    sanitized += char;
                    if (char === '"') inString = true;
                    continue;
                }

                if (escaped) {
                    if (code < 0x20) {
                        const escapedControl = JSON.stringify(char).slice(1, -1);
                        sanitized = sanitized.slice(0, -1) + slash + slash + escapedControl;
                    } else {
                        sanitized += char;
                    }
                    escaped = false;
                    continue;
                }

                if (code === 92) {
                    sanitized += char;
                    escaped = true;
                } else if (char === '"') {
                    sanitized += char;
                    inString = false;
                } else if (code < 0x20) {
                    sanitized += JSON.stringify(char).slice(1, -1);
                } else {
                    sanitized += char;
                }
            }

            if (sanitized === source) throw originalError;
            return JSON.parse(sanitized);
        }
    },

    /**
     * Validates a single question item against deterministic schema constraints.
     * Requires the canonical three-part item format (stimulus, stem, options).
     */
    validateQuestion(q) {
        if (!q || typeof q !== 'object') {
            return { isValid: false, error: 'Question is not a valid object.' };
        }

        if (typeof q.stimulus !== 'string' || q.stimulus.trim() === '') {
            return { isValid: false, error: 'Required educational stimulus is missing or empty.' };
        }

        if (typeof q.stem !== 'string' || q.stem.trim() === '') {
            return { isValid: false, error: 'Required question stem is missing or empty.' };
        }

        if (!Array.isArray(q.options) || q.options.length !== 4) {
            return { isValid: false, error: `Expected exactly 4 options, found ${Array.isArray(q.options) ? q.options.length : 0}.` };
        }
        for (let i = 0; i < q.options.length; i++) {
            const opt = q.options[i];
            if (typeof opt !== 'string' || opt.trim() === '') {
                return { isValid: false, error: `Option at index ${i} is empty or not a string.` };
            }
        }
        if (!Number.isInteger(q.answer_index) || q.answer_index < 0 || q.answer_index > 3) {
            return { isValid: false, error: `Invalid answer_index (${q.answer_index}). Expected integer from 0 to 3.` };
        }
        // Case-insensitive duplicate options check
        const normalizedSet = new Set(q.options.map(opt => opt.trim().toLowerCase()));
        if (normalizedSet.size !== 4) {
            return { isValid: false, error: 'Duplicate option choices detected.' };
        }
        // Missing required cognitive level metadata
        if (!q.cognitive_level || typeof q.cognitive_level !== 'string' || q.cognitive_level.trim() === '') {
            return { isValid: false, error: 'Missing required cognitive level metadata.' };
        }

        return { isValid: true };
    },

    /**
     * Checks a question for heuristic quality warnings and academic review notices.
     * Separated from deterministic structural schema validation.
     * @param {Object} q Target question item object
     * @param {Array<Object>} [allQuestions] Optional list of all questions in assessment for cross-checking
     * @returns {Array<string>} List of concise heuristic warning messages
     */
    checkHeuristicQualityWarnings(q, allQuestions = []) {
        const warnings = [];

        if (!q || typeof q !== 'object') return warnings;

        // 1. Option Structure & Weak/Absurd/Extreme Distractor Checks
        if (Array.isArray(q.options) && q.options.length === 4) {
            const strippedOpts = q.options.map(o => (typeof o === 'string' ? o.toLowerCase().replace(/[^\w]/g, '') : ''));
            const strippedSet = new Set(strippedOpts);
            if (strippedSet.size < 4) {
                warnings.push("Near-identical answer choices detected.");
            }

            const weakPhraseFound = q.options.some(o => {
                if (typeof o !== 'string') return false;
                const lower = o.toLowerCase();
                return lower.includes('all of the above') || 
                       lower.includes('none of the above') || 
                       lower.includes('both a and b') || 
                       lower.includes('both b and c');
            });
            if (weakPhraseFound) {
                warnings.push("Contains 'All/None of the above' style phrase; review distractor quality.");
            }

            // Check for absurd or joke distractors in options
            const absurdDistractor = q.options.some((o, idx) => {
                if (idx === q.answer_index || typeof o !== 'string') return false;
                const lower = o.toLowerCase();
                return lower.includes('relies on luck') ||
                       lower.includes('learning philosophy is boring') ||
                       lower.includes('mathematical equation') ||
                       lower.includes('makes the listener angry') ||
                       lower.includes('secret that only ancient philosophers possessed') ||
                       lower.includes('plan both fail');
            });
            if (absurdDistractor) {
                warnings.push("Weak or absurd distractor detected; option is easily eliminated without learning.");
            }

            // Check for extreme absolutes in distractors
            const extremeAbsolutes = q.options.some((o, idx) => {
                if (idx === q.answer_index || typeof o !== 'string') return false;
                const lower = o.toLowerCase();
                return lower.includes('impossible in any') ||
                       lower.includes('everyone knows it') ||
                       lower.includes('written in books') ||
                       lower.includes('all art schools') ||
                       /\b(always|never|solely|entirely)\b/i.test(lower);
            });
            if (extremeAbsolutes) {
                warnings.push("Distractor contains extreme absolutes (e.g. 'always', 'never', 'impossible in any'), making it overly easy to eliminate.");
            }

            // Option Length Clue Detection
            if (Number.isInteger(q.answer_index) && q.answer_index >= 0 && q.answer_index < 4) {
                const lengths = q.options.map(o => (typeof o === 'string' ? o.trim().length : 0));
                const correctLen = lengths[q.answer_index];
                const otherLens = lengths.filter((_, i) => i !== q.answer_index);
                const avgOther = otherLens.reduce((a, b) => a + b, 0) / 3;

                if (correctLen > 40 && avgOther > 0 && correctLen > avgOther * 2.2) {
                    warnings.push("Correct option is noticeably longer and more detailed than distractors (possible length giveaway clue).");
                }
            }
        }

        // 2. Short question stem check & Answer Leakage Detection
        const stemForReview = this.getItemStem(q);
        if (stemForReview) {
            const stemTrimmed = stemForReview.trim();
            if (stemTrimmed.length < 25) {
                warnings.push("Short question stem (possible missing contextual stimulus).");
            }

            // Answer Leakage Detection (Check if stem directly states or explicitly names target concept/answer)
            if (Array.isArray(q.options) && Number.isInteger(q.answer_index) && q.answer_index >= 0 && q.answer_index < 4) {
                const correctText = (q.options[q.answer_index] || '').trim();
                const lowerStem = stemTrimmed.toLowerCase();
                const lowerCorrect = correctText.toLowerCase();

                // 1. Verbatim Option Substring Leakage (>20 characters matching verbatim)
                if (correctText.length > 20 && lowerStem.includes(lowerCorrect)) {
                    warnings.push("Answer leakage: Question stem directly contains the correct answer text verbatim.");
                }

                // 2. Explicit Term Definition Leakage (e.g., stem asking "What is X?" where correct option IS "X")
                if (lowerCorrect.length > 5 && (lowerStem.includes(`what is ${lowerCorrect}`) || lowerStem.includes(`which refers to ${lowerCorrect}`) || lowerStem.includes(`is defined as ${lowerCorrect}`) || lowerStem.includes(`ethics of ${lowerCorrect}`))) {
                    warnings.push("Answer leakage: Question stem explicitly names target term being defined.");
                }
            }

            // Bloom's Taxonomy Mismatch Check
            const cogLevel = (q.cognitive_level || '').trim();
            if (cogLevel === 'Analyzing' || cogLevel === 'Evaluating') {
                const lower = stemTrimmed.toLowerCase();
                const isSimpleRecall = /^(ano ang|sino ang|kailan|tukuyin|identify|what is|who was|when did|define|which term|which word|which phrase|which concept)\b/i.test(lower);
                const hasContextualKeyword = /sitwasyon|halimbawa|scenario|suriin|paano|bakit|compare|analyze|evaluate|dataset|evidence/i.test(lower);

                if (isSimpleRecall && !hasContextualKeyword) {
                    warnings.push("Possible Bloom's Taxonomy mismatch: Labeled as HOTS (" + cogLevel + "), but question stem resembles factual recall.");
                }
            }
        }

        // 3. Duplicate question stem check across the assessment
        const currentStem = this.getItemStem(q);
        if (currentStem && Array.isArray(allQuestions) && allQuestions.length > 1) {
            const currentNormStem = currentStem.toLowerCase().replace(/[^\w]/g, '');
            const matchCount = allQuestions.filter(otherQ => {
                const otherStem = this.getItemStem(otherQ);
                if (!otherStem) return false;
                const otherNormStem = otherStem.toLowerCase().replace(/[^\w]/g, '');
                return currentNormStem === otherNormStem;
            }).length;

            if (matchCount > 1) {
                warnings.push("Duplicate or near-identical question stem detected across assessment.");
            }
        }

        return warnings;
    },

    /**
     * Balances answer positions (A, B, C, D) as evenly as mathematically possible
     * across all valid questions in an assessment using an unbiased Fisher-Yates shuffle.
     * @param {Array} results Array of competency result objects
     * @returns {Array} The updated results object with balanced options
     */
    balanceAssessmentAnswers(results) {
        if (!Array.isArray(results)) return results;

        // 1. Collect all valid question object references
        const validQuestionList = [];
        results.forEach(res => {
            const qs = AppLogic.getQuestions(res);
            qs.forEach(q => {
                const val = AppLogic.validateQuestion(q);
                if (val.isValid) {
                    delete q._validationError;
                    validQuestionList.push(q);
                } else {
                    q._validationError = val.error;
                }
            });
        });

        const N = validQuestionList.length;
        if (N === 0) return results;

        // 2. Build mathematically balanced target answer indices (0, 1, 2, 3)
        const baseCount = Math.floor(N / 4);
        const remainder = N % 4;

        // Determine which remainder letters get +1 extra item using a randomized order
        const remainderIndices = [0, 1, 2, 3];
        AppLogic.fisherYatesShuffle(remainderIndices);

        const targetCounts = [baseCount, baseCount, baseCount, baseCount];
        for (let r = 0; r < remainder; r++) {
            targetCounts[remainderIndices[r]] += 1;
        }

        // Build targetPool containing targetCounts[0] 0s, targetCounts[1] 1s, etc.
        const targetPool = [];
        for (let letterIdx = 0; letterIdx < 4; letterIdx++) {
            for (let c = 0; c < targetCounts[letterIdx]; c++) {
                targetPool.push(letterIdx);
            }
        }

        // Randomize the sequence of target positions across the assessment questions
        AppLogic.fisherYatesShuffle(targetPool);

        // 3. Rearrange options for each valid question using original index tracking and stable option IDs
        validQuestionList.forEach((q, k) => {
            const targetIndex = targetPool[k];

            // Ensure stable option IDs array exists
            if (!Array.isArray(q.option_ids) || q.option_ids.length !== 4) {
                q.option_ids = ['opt_0', 'opt_1', 'opt_2', 'opt_3'];
            }

            const origAnswerIdx = q.answer_index;
            const originalCorrectOption = q.options[origAnswerIdx];
            const originalCorrectOptionId = q.option_ids[origAnswerIdx];

            // Extract distractors and distractor IDs
            const distractorPairs = q.options
                .map((text, idx) => ({ text, id: q.option_ids[idx] }))
                .filter((_, idx) => idx !== origAnswerIdx);

            // Shuffle distractors
            AppLogic.fisherYatesShuffle(distractorPairs);

            // Reconstruct options array and option_ids array placing correct choice at targetIndex
            const newOptionPairs = [...distractorPairs];
            newOptionPairs.splice(targetIndex, 0, { text: originalCorrectOption, id: originalCorrectOptionId });

            q.options = newOptionPairs.map(p => p.text);
            q.option_ids = newOptionPairs.map(p => p.id);
            q.answer_index = targetIndex;

            if (q.rationale_details) {
                q.rationale_details.correct_option_id = originalCorrectOptionId;
            }
        });

        return results;
    },

    /**
     * Balances a single regenerated or refined question item.
     * Preserves the existing correct answer index if valid, or assigns a random position.
     * @param {Object} q Question object
     * @param {number} [preferredIndex] Preferred target index (0-3)
     * @returns {Object} Updated question object
     */
    balanceSingleItem(q, preferredIndex) {
        const val = AppLogic.validateQuestion(q);
        if (!val.isValid) {
            q._validationError = val.error;
            return q;
        }
        delete q._validationError;

        let targetIndex = (Number.isInteger(preferredIndex) && preferredIndex >= 0 && preferredIndex <= 3) 
            ? preferredIndex 
            : Math.floor(Math.random() * 4);

        const origAnswerIdx = q.answer_index;
        const originalCorrectOption = q.options[origAnswerIdx];

        const distractors = q.options.filter((_, idx) => idx !== origAnswerIdx);
        AppLogic.fisherYatesShuffle(distractors);

        const newOptions = [...distractors];
        newOptions.splice(targetIndex, 0, originalCorrectOption);

        q.options = newOptions;
        q.answer_index = targetIndex;

        return q;
    },

    /**
     * In-place Fisher-Yates shuffle helper.
     * @param {Array} array
     * @returns {Array}
     */
    fisherYatesShuffle(array) {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
        return array;
    }
};
