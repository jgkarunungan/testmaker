const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
    const storage = new Map();
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, String(value)),
            removeItem: key => storage.delete(key)
        },
        state: { selectedModel: 'test-model', systemPrompt: '{}' }
    });
    context.window = context;
    const run = code => vm.runInContext(code, context);
    for (const name of ['app-logic.js', 'app-session.js', 'ai-reviewer.js', 'agentic-coordinator.js']) {
        run(fs.readFileSync(path.join(__dirname, '../assets', name), 'utf8'));
    }
    run(`
        function question(text) {
            return { stimulus: 'A brief classroom context.', stem: text, question: text,
                options: ['First', 'Second', 'Third', 'Fourth'], answer_index: 0,
                cognitive_level: 'Remembering', rationale: 'Explanation' };
        }
        AgenticCoordinator.createSession({ name: 'Science' }, [
            { id: 'first', title: 'First competency', hours: 5 },
            { id: 'second', title: 'Second competency', hours: 1 }
        ], 6, 'A', 'Exam', { apiKey: 'test-key', selectedModel: 'test-model' });
        AppSession.activeSession.blueprintSlots.forEach((slot, index) => {
            slot.acceptedQuestion = AppSession.bindQuestionToSlot(question('Original ' + index), slot);
            slot.status = 'ACCEPTED';
        });
        AppSession.saveSession();
        const snapshot = AgenticCoordinator.buildResultsSnapshotFromBlueprint();
        AppReviewSession.createSession(snapshot, { selectedModel: 'test-model' });
        const targetId = 'c1-q0';
        const repairReport = {
            itemId: targetId, competency: 'Second competency', finalStatus: 'IMPROVE', autoRepairEligible: true,
            issues: [{ criterion: 'Clarity', severity: 'MAJOR', explanation: 'Revise wording' }]
        };
        AgenticCoordinator.activeSession.reviewReport = { itemReports: [repairReport] };
        AgenticCoordinator.activeSession.stepState = 'REPAIRING';
        const events = [];
        const onProgress = (step, action, message, session, progress) => {
            events.push({ step, action, message, progress: progress && { ...progress } });
            // Match the real page, whose progress renderer loads a fresh session object.
            AppSession.loadSavedSession();
        };
    `);
    return {
        context, run, storage,
        json: code => JSON.parse(run('JSON.stringify(' + code + ')'))
    };
}

test('repair emits live start and saved events and updates the exact slot for unequal competency counts', async () => {
    const h = harness();
    h.run(`
        callRefineSingleMCQ = async () => {
            if (events.at(-1).action !== 'REPAIR_ITEM') throw new Error('Missing live request event');
            return { success: true, text: JSON.stringify(question('Repaired sixth question')) };
        };
    `);
    await h.run('AgenticCoordinator.executeTargetedRepairs(AgenticCoordinator.activeSession, () => {}, onProgress)');
    assert.deepEqual(h.json('AppSession.activeSession.blueprintSlots.map(slot => slot.acceptedQuestion.question)'),
        ['Original 0', 'Original 1', 'Original 2', 'Original 3', 'Original 4', 'Repaired sixth question']);
    assert.deepEqual(h.json('events.map(event => event.action)'), ['REPAIR_ITEM', 'REPAIR_SAVED', 'REPAIR_ROUND_COMPLETE']);
    assert.match(h.run('events[0].message'), /Repair 1\/1 — question 6, attempt 1\/3/);
    assert.equal(h.run('events[0].progress.completed'), 0);
    assert.equal(h.run('events[1].progress.completed'), 1);
    assert.match(h.run('events[1].message'), /re-review pending/);
    assert.equal(h.run('AgenticCoordinator.activeSession.reviewReport'), null);
    assert.equal(JSON.parse(h.storage.get('testmaker_active_coordinator_session')).itemRepairCounts['c1-q0'], 1);
});

test('older saved reviews without slot IDs still target their competency correctly', async () => {
    const h = harness();
    h.run(`
        delete AppReviewSession.activeSession.originalItemMap[targetId].slotId;
        callRefineSingleMCQ = async () => ({ success: true, text: JSON.stringify(question('Legacy repair')) });
    `);
    await h.run('AgenticCoordinator.executeTargetedRepairs(AgenticCoordinator.activeSession, () => {}, onProgress)');
    assert.equal(h.run('AppSession.activeSession.blueprintSlots[5].acceptedQuestion.question'), 'Legacy repair');
    assert.equal(h.run('AppSession.activeSession.blueprintSlots[2].acceptedQuestion.question'), 'Original 2');
});

test('invalid repair is logged and the original question remains intact', async () => {
    const h = harness();
    h.run('callRefineSingleMCQ = async () => ({ success: true, text: JSON.stringify({ question: "Invalid" }) });');
    await h.run('AgenticCoordinator.executeTargetedRepairs(AgenticCoordinator.activeSession, () => {}, onProgress)');
    assert.equal(h.run('AppSession.activeSession.blueprintSlots[5].acceptedQuestion.question'), 'Original 5');
    assert.equal(h.run('events[1].action'), 'REPAIR_REJECTED');
    assert.match(h.run('events[1].message'), /Previous question retained/);
});

test('network failure reports the specific repair and pauses the coordinator with its draft preserved', async () => {
    const h = harness();
    h.run('callRefineSingleMCQ = async () => { throw new Error("Network interrupted"); };');
    await assert.rejects(h.run('AgenticCoordinator.runCoordinatorLoop({ onProgress })'), /Network interrupted/);
    assert.equal(h.run('AgenticCoordinator.activeSession.stepState'), 'PAUSED');
    assert.equal(h.run('AgenticCoordinator.isExecuting'), false);
    assert.ok(h.json('events.map(event => event.action)').includes('REPAIR_FAILED'));
    assert.equal(h.run('AppSession.activeSession.blueprintSlots[5].acceptedQuestion.question'), 'Original 5');
    assert.equal(h.run('AgenticCoordinator.activeSession.needsReaudit'), true);
});

test('missing question metadata stops visibly instead of silently repeating repair rounds', async () => {
    const h = harness();
    h.run('AppReviewSession.activeSession.originalItemMap = {};');
    await assert.rejects(h.run('AgenticCoordinator.runCoordinatorLoop({ onProgress })'), /could not locate question/);
    assert.equal(h.run('AgenticCoordinator.activeSession.stepState'), 'PAUSED');
    assert.equal(h.run('events.at(-1).action'), 'REPAIR_FAILED');
});

test('three repairs per question remain the limit', async () => {
    const h = harness();
    h.run('AgenticCoordinator.activeSession.itemRepairCounts[targetId] = 3;');
    assert.equal(h.run('AgenticCoordinator.selectNextPermittedAction(AgenticCoordinator.activeSession).action'),
        'ESCALATE_TO_TEACHER');
});

test('quality audit forwards batch progress before returning the report', async () => {
    const h = harness();
    h.run(`
        AIReviewer.reviewAssessment = async (snapshot, options) => {
            options.onProgress(1, 5, 6);
            options.onProgress(6, 6, 6);
            return { itemReports: [] };
        };
    `);
    await h.run('AgenticCoordinator.executeQualityAudit(AgenticCoordinator.activeSession, () => {}, onProgress)');
    assert.deepEqual(h.json('events.map(event => event.message)'),
        ['Reviewing questions 1–5 of 6.', 'Reviewing questions 6–6 of 6.']);
    assert.equal(h.run('events[1].progress.completed'), 5);
    assert.equal(h.run('AgenticCoordinator.activeSession.needsReaudit'), false);
});

test('repair requests use the rate scheduler and forward wait notifications', async () => {
    const h = harness();
    h.run(fs.readFileSync(path.join(__dirname, '../assets/ai-core.js'), 'utf8'));
    h.run(`
        const waits = [];
        let scheduled = false;
        let reconciled = false;
        AIScheduler = {
            async scheduleRequest(prompt, options) {
                scheduled = true;
                options.onThrottled(1200);
                return { timestamp: 1 };
            },
            reconcileUsage() { reconciled = true; }
        };
        getModelsToTry = () => [{}];
        executeAiRequest = async () => {
            if (!scheduled) throw new Error('Repair bypassed scheduler');
            return { success: true, text: JSON.stringify(question('Scheduled repair')),
                diagnostics: { usageMetadata: { promptTokenCount: 10 } } };
        };
    `);
    await h.run(`callRefineSingleMCQ({
        apiKey: 'test', subject: 'Science', competency: 'Forces', questionItem: question('Original'),
        reviewFinding: 'Clarify', selectedModel: 'test', onThrottled: ms => waits.push(ms)
    })`);
    assert.deepEqual(h.json('waits'), [1200]);
    assert.equal(h.run('reconciled'), true);
});
