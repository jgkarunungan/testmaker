const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
    const saved = new Map();
    const context = vm.createContext({
        console, state: { apiKey: 'SECRET_API_KEY_NOT_FOR_EXPORT' },
        fetch() { throw new Error('No network calls allowed'); },
        executeAiRequest() { throw new Error('No API calls allowed'); },
        localStorage: {
            getItem: key => saved.get(key) ?? null,
            setItem: (key, value) => saved.set(key, String(value)),
            removeItem: key => saved.delete(key)
        }
    });
    const run = text => vm.runInContext(text, context);
    for (const file of ['app-logic.js', 'app-session.js', 'prompt-workflow.js']) {
        run(fs.readFileSync(path.join(__dirname, '../assets', file), 'utf8'));
    }
    run([
        "const subject = { id: 'subject', name: 'History', schoolYearId: 'year', competencies:",
        "Array.from({ length: 6 }, (_, index) => ({ id: 'comp-' + index, title: 'Evaluate historical claims', hours: 7,",
        "bank: index < 2 ? 'S1' : index < 4 ? 'S2' : 'ADDITIONAL', term: 'T2',",
        "notes: 'Taught scope ' + index, cognitiveCeiling: 'Evaluating' })) };",
        "const competencies = AppLogic.getAssessmentCompetencies(subject, 'T2', 'TERM');",
        "let workflow = PromptWorkflow.create(subject, competencies, 60, 'B', 'Term 2', { termKey: 'T2', target: 'TERM' });",
        "function response(entries, examIssues = []) { return JSON.stringify({ packetId: PromptWorkflow.packetId(workflow), stage: workflow.stage,",
        "[workflow.stage === 'generate' || workflow.stage === 'repair' ? 'questions' : 'reviews']: entries, exam_issues: examIssues }); }",
        "function question(slot) { return { slotId: slot.slotId, stimulus: 'A community compares historical evidence.',",
        "stem: 'Which comparison fits ' + slot.slotId + '?',",
        "options: ['Same sources and measures', 'Different periods only', 'Popular opinions only', 'An unrelated source'],",
        "answer_index: 0, cognitive_level: slot.plannedBloomLevel, rationale: 'SECRET_ORIGINAL_RATIONALE' }; }",
        "function review(slot) { return { slotId: slot.slotId, best_answer_index: slot.acceptedQuestion.answer_index,",
        "assessed_level: slot.plannedBloomLevel, unique_answer: true, verdict: 'KEEP', reason: 'Independent evidence supports this option.' }; }",
        "function generateAll() { workflow = PromptWorkflow.accept(workflow, response(PromptWorkflow.targets(workflow).map(question))); }",
        "function reviewAll() { workflow = PromptWorkflow.accept(workflow, response(PromptWorkflow.targets(workflow).map(review))); }"
    ].join('\n'));
    return { run, json: code => JSON.parse(run('JSON.stringify(' + code + ')')), saved };
}

test('the keyless pipeline retains six competencies and requires blind review and verification before finalization', () => {
    const h = harness();
    assert.throws(() => h.run('PromptWorkflow.results(workflow)'), /every slot/);
    h.run('generateAll()');
    assert.equal(h.run('workflow.stage'), 'blind_review');
    assert.throws(() => h.run('PromptWorkflow.results(workflow)'), /Complete blind review/);
    h.run('reviewAll()');
    assert.equal(h.run('workflow.stage'), 'verification');
    h.run('reviewAll(); const results = PromptWorkflow.results(workflow);');
    assert.equal(h.run('workflow.stage'), 'ready');
    assert.equal(h.run('results.length'), 6);
    assert.equal(h.run('new Set(results.map(result => result.competencyId)).size'), 6);
    assert.deepEqual(h.json('results.map(result => result.questions.length)'), [10, 10, 10, 10, 10, 10]);
    assert.equal(h.run('AppLogic.validateAssessmentCoverage(results).verified'), true);
    assert.equal(h.run('AppLogic.generateTOSCSV(results, subject.name, "B").split("\\n").filter(line => line.startsWith(\'"\')).length'), 6);
});

test('prompts include the standards, allocations and ceilings without credentials or changing the Gemini draft', () => {
    const h = harness();
    const prompt = h.run('PromptWorkflow.buildPrompt(workflow)');
    for (const phrase of ['60% LOTS', '70% / 20%', 'Never combine', 'Distractors', 'Batay sa aralin', 'ceiling']) {
        assert.ok(prompt.includes(phrase), phrase);
    }
    assert.ok(!prompt.includes('SECRET_API_KEY_NOT_FOR_EXPORT'));
    assert.equal(h.run('AppSession.activeSession'), null);
});

test('blind review hides keys and rationales; final verification reveals them only after blind solving', () => {
    const h = harness();
    h.run('generateAll()');
    const blind = h.run('PromptWorkflow.buildPrompt(workflow)');
    assert.ok(blind.includes('FRESH CHAT'));
    for (const secret of ['"answer_index"', 'SECRET_ORIGINAL_RATIONALE', '"option_ids"', '"repairHistory"']) {
        assert.ok(!blind.includes(secret), secret);
    }
    h.run('reviewAll()');
    const verification = h.run('PromptWorkflow.buildPrompt(workflow)');
    assert.ok(verification.includes('SECRET_ORIGINAL_RATIONALE'));
    assert.ok(verification.includes('"priorBlindSolutions"'));
    assert.ok(verification.includes('open-key explanation audit'));
});

test('partial generation resumes remaining slots and stale or repeated replies cannot overwrite accepted items', () => {
    const h = harness();
    h.run('const originalReply = response([question(PromptWorkflow.targets(workflow)[0])]); workflow = PromptWorkflow.accept(workflow, originalReply);');
    assert.equal(h.run('PromptWorkflow.targets(workflow).length'), 59);
    assert.equal(h.run('workflow.stage'), 'generate');
    assert.throws(() => h.run('PromptWorkflow.accept(workflow, originalReply)'), /different prompt/);
    assert.throws(() => h.run('PromptWorkflow.accept(workflow, response([question(workflow.session.blueprintSlots[0])]))'), /already imported/);
    assert.equal(h.run('workflow.session.blueprintSlots.filter(slot => slot.acceptedQuestion).length'), 1);
});

test('invalid JSON, IDs, levels and repeated options reject atomically', () => {
    const h = harness();
    const original = h.run('JSON.stringify(workflow)');
    for (const expression of [
        'PromptWorkflow.accept(workflow, "invalid")',
        'PromptWorkflow.accept(workflow, response([{ ...question(PromptWorkflow.targets(workflow)[0]), slotId: "unknown" }]))',
        'PromptWorkflow.accept(workflow, response([question(PromptWorkflow.targets(workflow)[0]), question(PromptWorkflow.targets(workflow)[0])]))',
        'PromptWorkflow.accept(workflow, response([{ ...question(PromptWorkflow.targets(workflow)[0]), cognitive_level: "Evaluating" }]))',
        'PromptWorkflow.accept(workflow, response([{ ...question(PromptWorkflow.targets(workflow)[0]), options: ["Same", "Same", "Other", "Fourth"] }]))'
    ]) {
        assert.throws(() => h.run(expression));
        assert.equal(h.run('JSON.stringify(workflow)'), original);
    }
});

test('a hidden-key disagreement forces targeted repair despite KEEP, preserving every other question', () => {
    const h = harness();
    h.run('generateAll(); const originalQuestions = JSON.stringify(workflow.session.blueprintSlots.map(slot => slot.acceptedQuestion));');
    h.run('const reviews = PromptWorkflow.targets(workflow).map(review); reviews[12].best_answer_index = 1; workflow = PromptWorkflow.accept(workflow, response(reviews));');
    assert.equal(h.run('workflow.stage'), 'repair');
    assert.equal(h.run('PromptWorkflow.targets(workflow).length'), 1);
    h.run('workflow = PromptWorkflow.accept(workflow, response(PromptWorkflow.targets(workflow).map(slot => ({ ...question(slot), stem: "Repaired comparison?" }))));');
    assert.equal(h.run('workflow.stage'), 'blind_review');
    const changes = h.json('workflow.session.blueprintSlots.map((slot, index) => JSON.stringify(slot.acceptedQuestion) !== JSON.stringify(JSON.parse(originalQuestions)[index]))');
    assert.deepEqual(changes.map((changed, index) => changed ? index : -1).filter(index => index !== -1), [12]);
    h.run('reviewAll()');
    assert.equal(h.run('workflow.stage'), 'verification');
    h.run('reviewAll()');
    assert.equal(h.run('workflow.stage'), 'ready');
});

test('uncertain independent answers require teacher review and cannot finalize as verified', () => {
    const h = harness();
    h.run('generateAll(); const reviews = PromptWorkflow.targets(workflow).map(review); reviews[0].best_answer_index = null; workflow = PromptWorkflow.accept(workflow, response(reviews));');
    assert.equal(h.run('workflow.stage'), 'teacher_review');
    assert.throws(() => h.run('PromptWorkflow.results(workflow)'), /Complete blind review/);
    assert.equal(h.run('PromptWorkflow.results(workflow, true)[0].assessmentStatus'), 'Teacher Review Required');
});

test('cross-item findings prevent final completion even when all independent answers agree', () => {
    const h = harness();
    h.run('generateAll(); reviewAll(); workflow = PromptWorkflow.accept(workflow, response(PromptWorkflow.targets(workflow).map(review), [{ slotIds: ["slot_c0_s0", "slot_c1_s0"], action: "REPAIR", reason: "The second item reveals the first answer." }]));');
    assert.equal(h.run('workflow.stage'), 'repair');
    assert.equal(h.run('PromptWorkflow.targets(workflow).length'), 2);
});

test('partial review packets include the rest of the exam for comparison without exposing keys', () => {
    const h = harness();
    h.run('generateAll(); workflow = PromptWorkflow.accept(workflow, response([review(PromptWorkflow.targets(workflow)[0])]));');
    const prompt = h.run('PromptWorkflow.buildPrompt(workflow)');
    assert.ok(prompt.includes('"otherQuestions"'));
    assert.ok(!prompt.includes('SECRET_ORIGINAL_RATIONALE'));
    assert.ok(!prompt.includes('"answer_index"'));
    assert.equal(h.run('PromptWorkflow.targets(workflow).length'), 59);
    h.run('reviewAll()');
    assert.equal(h.run('workflow.stage'), 'verification');
});

test('saved progress and a selected-item repair fork preserve the original exam and six notes', () => {
    const h = harness();
    h.run('generateAll(); reviewAll(); reviewAll(); PromptWorkflow.save(workflow); PromptWorkflow.active = null; const restored = PromptWorkflow.load();');
    assert.equal(h.run('restored.stage'), 'ready');
    h.run('const results = PromptWorkflow.results(restored); const repaired = PromptWorkflow.fromResults(results, ["slot_c2_s0"], "Improve distractors");');
    assert.equal(h.run('repaired.stage'), 'repair');
    assert.equal(h.run('repaired.session.competencyRoster.length'), 6);
    assert.equal(h.run('PromptWorkflow.targets(repaired).length'), 1);
    assert.equal(h.run('PromptWorkflow.targets(repaired)[0].competencyId'), 'comp-2');
    assert.equal(h.run('repaired.findings[0].reason'), 'Improve distractors');
    assert.equal(h.run('results[0].assessmentId === repaired.session.sessionId'), false);
    assert.deepEqual(h.json('results.map(result => result.notes)'), Array.from({ length: 6 }, (_, index) => 'Taught scope ' + index));
});

test('a rationale defect in final verification returns only the defective item to repair and requires blind review again', () => {
    const h = harness();
    h.run('generateAll(); reviewAll(); const reports = PromptWorkflow.targets(workflow).map(review); reports[7].verdict = "REPAIR"; reports[7].reason = "Rationale explains a different option"; workflow = PromptWorkflow.accept(workflow, response(reports));');
    assert.equal(h.run('workflow.stage'), 'repair');
    assert.equal(h.run('PromptWorkflow.targets(workflow).length'), 1);
    h.run('workflow = PromptWorkflow.accept(workflow, response(PromptWorkflow.targets(workflow).map(question)));');
    assert.equal(h.run('workflow.stage'), 'blind_review');
    assert.ok(!h.run('PromptWorkflow.buildPrompt(workflow)').includes('SECRET_ORIGINAL_RATIONALE'));
});

test('changing a question after its blind review invalidates completion', () => {
    const h = harness();
    h.run('generateAll(); reviewAll(); reviewAll(); workflow.session.blueprintSlots[0].acceptedQuestion.rationale = "Edited later";');
    assert.throws(() => h.run('PromptWorkflow.results(workflow)'), /Complete blind review/);
});

test('mismatched response errors show expected and received identifiers while preserving the saved draft', () => {
    const h = harness();
    h.run('PromptWorkflow.save(workflow); const before = JSON.stringify(workflow);');
    const id = h.run('PromptWorkflow.packetId(workflow)');
    assert.throws(() => h.run('PromptWorkflow.accept(workflow, JSON.stringify({ packetId: "another:generate:0", stage: "generate", questions: [] }))'), error => {
        assert.ok(error.message.includes('Expected packetId: ' + id));
        assert.ok(error.message.includes('Received packetId: another:generate:0'));
        assert.ok(error.message.includes('Resume or restore'));
        return true;
    });
    assert.equal(h.run('JSON.stringify(PromptWorkflow.load()) === before'), true);
});

test('reimporting a generation reply after progress reports the advanced stage explicitly', () => {
    const h = harness();
    h.run('const oldReply = response(PromptWorkflow.targets(workflow).map(question)); workflow = PromptWorkflow.accept(workflow, oldReply);');
    assert.throws(() => h.run('PromptWorkflow.accept(workflow, oldReply)'), error => {
        assert.ok(error.message.includes('Expected stage: blind_review'));
        assert.ok(error.message.includes('Received stage: generate'));
        assert.ok(error.message.includes('has advanced'));
        return true;
    });
    assert.equal(h.run('workflow.stage'), 'blind_review');
});

test('import without a resumed workspace explains how to proceed', () => {
    const h = harness();
    assert.throws(() => h.run('PromptWorkflow.accept(null, "{}")'), /Resume your ChatGPT Workspace/);
});

test('a failed storage write preserves the previous active workspace', () => {
    const h = harness();
    h.run('PromptWorkflow.save(workflow); const originalActive = PromptWorkflow.active; localStorage.setItem = () => { throw new Error("Storage full"); };');
    assert.throws(() => h.run('generateAll(); PromptWorkflow.save(workflow);'), /Storage full/);
    assert.equal(h.run('PromptWorkflow.active === originalActive'), true);
});
