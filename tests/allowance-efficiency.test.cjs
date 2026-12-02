const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function engine() {
    const data = new Map();
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        state: { systemPrompt: '{}' },
        localStorage: {
            getItem: key => data.get(key) ?? null,
            setItem: (key, value) => data.set(key, String(value)),
            removeItem: key => data.delete(key)
        }
    });
    context.window = context;
    const run = code => vm.runInContext(code, context);
    for (const file of ['app-logic.js', 'app-session.js', 'ai-reviewer.js', 'agentic-coordinator.js']) {
        run(fs.readFileSync(path.join(__dirname, '../assets', file), 'utf8'));
    }
    run(`
        function question(text, level = 'Remembering') {
            return { stimulus: 'A brief classroom context.', stem: text, question: text,
                options: ['A', 'B', 'C', 'D'], answer_index: 0,
                cognitive_level: level, rationale: 'Explanation' };
        }
        const snapshot = [{ subjectName: 'Science', category: 'B', competency: 'Forces',
            notes: 'Taught concepts', questions: [question('First'), question('Second'), question('Third')] }];
        const prior = AppReviewSession.createSession(snapshot, { selectedModel: 'test-model' });
        prior.status = 'COMPLETED';
        prior.reviewBatchItems.forEach(item => {
            prior.completedItemIds.push(item.item_id);
            prior.itemReviewMap[item.item_id] = { item_id: item.item_id, independent_best_answer_index: 0 };
        });
        AppReviewSession.saveSession();
        AIReviewer.runReviewSessionLoop = async () => {
            const session = AppReviewSession.activeSession;
            return {
                cached: session.completedItemIds,
                pending: session.reviewBatchItems.filter(item => !session.completedItemIds.includes(item.item_id)).map(item => item.item_id),
                total: session.totalItems
            };
        };
    `);
    return { run, json: code => JSON.parse(run('JSON.stringify(' + code + ')')) };
}

test('after one repair only the changed question is sent for another AI review', async () => {
    const e = engine();
    e.run("snapshot[0].questions[1] = question('Repaired second question');");
    const result = await e.run("AIReviewer.reviewAssessment(snapshot, { apiKey: 'fake', selectedModel: 'test-model', reuseUnchangedReviews: true })");
    assert.deepEqual(Array.from(result.cached), ['c0-q0', 'c0-q2']);
    assert.deepEqual(Array.from(result.pending), ['c0-q1']);
    assert.equal(result.total, 3);
});

test('review cache invalidates changed notes, answers, category and model', async () => {
    for (const change of [
        "snapshot[0].notes = 'Different scope';",
        "snapshot[0].questions.forEach(q => q.answer_index = 1);",
        "snapshot[0].category = 'A';"
    ]) {
        const e = engine();
        e.run(change);
        const result = await e.run("AIReviewer.reviewAssessment(snapshot, { apiKey: 'fake', selectedModel: 'test-model', reuseUnchangedReviews: true })");
        assert.equal(result.pending.length, 3);
    }
    const e = engine();
    const result = await e.run("AIReviewer.reviewAssessment(snapshot, { apiKey: 'fake', selectedModel: 'other-model', reuseUnchangedReviews: true })");
    assert.equal(result.pending.length, 3);
});

test('an explicitly requested fresh review still reviews the whole exam', async () => {
    const e = engine();
    const result = await e.run("AIReviewer.reviewAssessment(snapshot, { apiKey: 'fake', selectedModel: 'test-model' })");
    assert.equal(result.pending.length, 3);
});

test('generation uses six items, backs down after truncation and preserves slot levels', async () => {
    const e = engine();
    e.run(`
        AgenticCoordinator.createSession({ name: 'Science' }, [
            { id: 'evaluate', title: 'Evaluate choices', hours: 1 }
        ], 100, 'B', 'Exam', { apiKey: 'fake', selectedModel: 'test-model' });
        const batches = [];
        const events = [];
        callGenerateMCQMicroBatch = async inputs => {
            batches.push(inputs.targetSlots.length);
            if (inputs.targetSlots.length === 6) throw new Error('MAX_TOKENS');
            return { success: true, text: JSON.stringify({
                questions: inputs.targetSlots.map(slot => question('Question ' + slot.slotId, slot.plannedBloomLevel))
            }) };
        };
    `);
    await e.run("AgenticCoordinator.executeGenerateMicroBatch(AgenticCoordinator.activeSession, () => {}, (...args) => events.push(args[1]))");
    assert.equal(e.run('AgenticCoordinator.activeSession.batchSize'), 3);
    assert.deepEqual(e.json('events'), ['REDUCE_BATCH']);
    await e.run("AgenticCoordinator.executeGenerateMicroBatch(AgenticCoordinator.activeSession, () => {})");
    assert.deepEqual(e.json('batches'), [6, 3]);
    assert.equal(e.run("AppSession.activeSession.blueprintSlots.filter(slot => slot.status === 'ACCEPTED').length"), 3);
    assert.ok(e.run("AppSession.activeSession.blueprintSlots.filter(slot => slot.status === 'ACCEPTED').every(slot => slot.acceptedQuestion.cognitive_level === slot.plannedBloomLevel)"));
});

test('request estimate accounts for competency and cognitive-level boundaries', () => {
    const e = engine();
    e.run(`const plan = AppSession.createBlueprint([{ title: 'Evaluate choices', hours: 1 }], 60, 'B');
        const estimate = AppLogic.estimateInitialRequests(plan.slots);`);
    const result = e.json('estimate');
    assert.equal(result.total, result.generation + result.review);
    assert.equal(result.review, 6);
    assert.ok(result.generation < 30);
});
