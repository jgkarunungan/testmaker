const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function engine() {
    const storage = new Map();
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, String(value)),
            removeItem: key => storage.delete(key)
        }
    });
    context.window = context;
    const run = code => vm.runInContext(code, context);
    for (const name of ['app-logic.js', 'app-session.js', 'ai-reviewer.js', 'agentic-coordinator.js']) {
        run(fs.readFileSync(path.join(__dirname, '../assets', name), 'utf8'));
    }
    return {
        run,
        json: code => JSON.parse(run('JSON.stringify(' + code + ')'))
    };
}

function setupReview(e) {
    e.run(`
        const item = {
            stimulus: 'A class reviews a short report about river testing.',
            stem: 'Which source provides the measurement?',
            options: [
                'The laboratory report',
                'The meeting attendance list',
                'The delivery schedule',
                'The classroom seating chart'
            ],
            answer_index: 0,
            cognitive_level: 'Remembering',
            rationale: 'The report records the measured result.'
        };
        const review = {
            independent_best_answer_index: 0,
            defensible_answer_indices: [0],
            answer_uniqueness_status: 'UNIQUE_CORRECT',
            actual_cognitive_level: 'Remembering',
            difficulty_appropriateness: 'TOO_DIFFICULT',
            shs_suitability: true,
            competency_alignment: true,
            instructional_coverage: true,
            language_consistency: true,
            distractor_assessment: {
                '0': { plausible: false, misconception: 'Correct answer' },
                '1': { plausible: true, misconception: 'Confuses report with attendance data' },
                '2': { plausible: true, misconception: 'Confuses measurement with scheduling' },
                '3': { plausible: true, misconception: 'Confuses report with classroom records' }
            },
            recommended_status: 'IMPROVE_TOO_DIFFICULT',
            issues: [{ criterion: 'Reading burden', severity: 'WARNING', explanation: 'Optional note.' }]
        };
        const softResult = AIReviewer.applyHardFailureRulesAndDiscrepancies(review, item, [item]);
    `);
}

test('subjective difficulty note keeps a valid on-level item and does not auto-repair it', () => {
    const e = engine();
    setupReview(e);
    const result = e.json('softResult');
    assert.equal(result.finalStatus, 'KEEP');
    assert.equal(result.autoRepairEligible, false);
    assert.equal(result.normalizedStatus, 'IMPROVE_TOO_DIFFICULT');
});

test('a genuine cognitive-level mismatch is eligible for targeted repair', () => {
    const e = engine();
    setupReview(e);
    const result = e.json(`AIReviewer.applyHardFailureRulesAndDiscrepancies({
        independent_best_answer_index: 0,
        defensible_answer_indices: [0],
        answer_uniqueness_status: 'UNIQUE_CORRECT',
        actual_cognitive_level: 'Analyzing',
        distractor_assessment: { '0': {}, '1': {}, '2': {}, '3': {} },
        recommended_status: 'IMPROVE_COGNITIVE_MISMATCH',
        issues: []
    }, item, [item])`);
    assert.equal(result.finalStatus, 'IMPROVE');
    assert.equal(result.autoRepairEligible, true);
    assert.equal(result.cognitiveLevelMismatch, true);
});

test('teacher-review status is escalated instead of automatically rewritten', () => {
    const e = engine();
    setupReview(e);
    const result = e.json(`AIReviewer.applyHardFailureRulesAndDiscrepancies({
        independent_best_answer_index: 0,
        defensible_answer_indices: [0],
        answer_uniqueness_status: 'UNIQUE_CORRECT',
        actual_cognitive_level: 'Remembering',
        distractor_assessment: { '0': {}, '1': {}, '2': {}, '3': {} },
        recommended_status: 'TEACHER_REVIEW',
        issues: []
    }, item, [item])`);
    assert.equal(result.finalStatus, 'TEACHER_REVIEW');
    assert.equal(result.autoRepairEligible, false);
    assert.equal(result.requiresTeacherReview, true);
});

test('coordinator completes with optional notes, repairs clear defects, and escalates uncertain reviews', () => {
    const e = engine();
    const soft = { finalStatus: 'KEEP', normalizedStatus: 'IMPROVE_OTHER', autoRepairEligible: false };
    const hard = { finalStatus: 'IMPROVE', autoRepairEligible: true };
    const teacher = { finalStatus: 'TEACHER_REVIEW', autoRepairEligible: false, requiresTeacherReview: true };
    for (const [report, expected] of [
        [soft, 'COMPLETE_ASSESSMENT'],
        [hard, 'REPAIR_DEFECTIVE_ITEMS'],
        [teacher, 'ESCALATE_TO_TEACHER']
    ]) {
        e.run(`sessionForDecision = {
            reviewReport: { itemReports: [${JSON.stringify(report)}] },
            itemRepairCounts: {},
            examWideFindingsAudited: true
        };`);
        assert.equal(e.run('AgenticCoordinator.selectNextPermittedAction(sessionForDecision).action'), expected);
    }
});
