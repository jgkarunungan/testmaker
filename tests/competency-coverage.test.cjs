const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const subject = {
  "id": "1796035166138",
  "name": "Pag-aaral ng Kasaysayan at Lipunang Pilipino",
  "schoolYearId": "sy-2026-2027",
  "termExamSources": {
    "T1": {
      "includeS2": true,
      "includeS1": true,
      "includeAdditional": true,
      "includeUnassigned": true
    },
    "T2": {
      "includeUnassigned": false,
      "includeAdditional": true,
      "includeS1": true,
      "includeS2": true
    },
    "T3": {
      "includeS1": true,
      "includeAdditional": true,
      "includeUnassigned": true,
      "includeS2": true
    }
  },
  "competencies": [
    {
      "id": "comp-1796035254376-621",
      "title": "Natataya ang bunga ng pakikiangkop ng mga Pilipino sa pagsulong ng kamalayang Pilipino. ",
      "bank": "ADDITIONAL",
      "term": "T2",
      "hours": "7",
      "notes": "Notes for comp-1796035254376-621"
    },
    {
      "id": "comp-1796035268904-1",
      "title": "Naiuugnay ang personal sa pangkalahatang karanasan ng pakikibaka at pakikiangkop.",
      "bank": "ADDITIONAL",
      "term": "T2",
      "hours": "7",
      "notes": "Notes for comp-1796035268904-1"
    },
    {
      "id": "comp-1796039683133-217",
      "title": "Naipaliliwanag ang kahulugan at katuturan ng pakikibaka bilang salik sa pag-usbong ng  kamalayang Pilipino.",
      "bank": "S1",
      "term": "T2",
      "hours": "7",
      "notes": "Notes for comp-1796039683133-217"
    },
    {
      "id": "comp-1796039852728-467",
      "title": "Nasusuri ang mga kolektibong karanasan ng pakikibaka laban sa mga dayuhan gamit ang piling kaso (cases) sa kasaysayan.",
      "bank": "S1",
      "term": "T2",
      "hours": "7",
      "notes": "Notes for comp-1796039852728-467"
    },
    {
      "id": "comp-1796040111470-207",
      "title": "Natataya ang bunga ng mga kilusang panlipunan tulad ng kilusang agraryo, propaganda, at  himagsikan sa pagsusulong ng kamalayang Pilipino. ",
      "bank": "S2",
      "term": "T2",
      "hours": "8",
      "notes": "Notes for comp-1796040111470-207"
    },
    {
      "id": "comp-1796040131117-412",
      "title": "Nasusuri ang kolektibong karanasan ng pakikiangkop sa panahon ng pagsasarili gamit ang piling  kaso (cases).",
      "bank": "S2",
      "term": "T2",
      "hours": "6",
      "notes": "Notes for comp-1796040131117-412"
    }
  ]
};

function engine(input = subject) {
    const storage = new Map();
    const context = vm.createContext({
        console, fixture: JSON.parse(JSON.stringify(input)),
        state: { systemPrompt: '{}' },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, String(value)),
            removeItem: key => storage.delete(key)
        }
    });
    context.window = context;
    const run = code => vm.runInContext(code, context);
    for (const file of ['app-logic.js', 'app-session.js', 'ai-reviewer.js', 'agentic-coordinator.js']) {
        run(fs.readFileSync(path.join(__dirname, '../assets', file), 'utf8'));
    }
    run(`
        const scope = { termKey: 'T2', target: 'TERM' };
        const selected = AppLogic.getAssessmentCompetencies(fixture, 'T2', 'TERM');
        function makeQuestion(slot) {
            return { stimulus: 'A community compares two approaches.', stem: 'Which approach fits ' + slot.slotId + '?',
                options: ['Use the same measures', 'Change the location', 'Ask for opinions', 'Use another sample'],
                answer_index: 0, cognitive_level: slot.plannedBloomLevel, rationale: 'Use a consistent measure.' };
        }
        function start() {
            AgenticCoordinator.createSession(fixture, selected, 60, 'B', 'Term 2',
                { apiKey: 'fake', assessmentScope: scope });
        }
        function acceptAll() {
            AppSession.activeSession.blueprintSlots.forEach(slot => {
                slot.acceptedQuestion = AppSession.bindQuestionToSlot(makeQuestion(slot), slot);
                slot.status = 'ACCEPTED';
            });
            AppSession.saveSession();
        }
    `);
    return { run, json: code => JSON.parse(run('JSON.stringify(' + code + ')')) };
}

test('the real six-competency subject retains six groups, 42 hours and 60 items in both assembly paths and TOS', () => {
    const e = engine();
    e.run('start(); acceptAll(); const results = AgenticCoordinator.buildResultsSnapshotFromBlueprint();');
    assert.deepEqual(e.json('results.map(result => result.bank)'), ['S1', 'S1', 'S2', 'S2', 'ADDITIONAL', 'ADDITIONAL']);
    assert.deepEqual(e.json('results.map(result => result.questions.length)'), [10, 10, 11, 9, 10, 10]);
    assert.equal(e.run('AgenticCoordinator.validateCompletedResultsSnapshot(results).competencyCount'), 6);
    assert.equal(e.run('results.reduce((sum, result) => sum + Number(result.hours), 0)'), 42);
    for (const expression of ['results', 'AppSession.assembleFinalResults()', 'AppSession.finalizeAssessmentAssembly()']) {
        const rows = e.run(`AppLogic.generateTOSCSV(${expression}, fixture.name, 'B')`).split('\n');
        assert.equal(rows.filter(row => row.startsWith('"')).length, 6);
        assert.match(rows.find(row => row.startsWith('TOTAL,')), /^TOTAL,42,100%,60,60,/);
        assert.equal(e.run(`AppLogic.validateAssessmentCoverage(JSON.parse(JSON.stringify(${expression}))).verified`), true);
    }
});

test('same-title competencies keep their own notes and questions during actual mocked generation and review batching', async () => {
    const input = JSON.parse(JSON.stringify(subject));
    input.competencies.forEach(comp => { comp.title = 'Evaluate choices'; });
    const e = engine(input);
    e.run(`start(); const batches = [];
        callGenerateMCQMicroBatch = async inputs => {
            batches.push(inputs.targetSlots.map(slot => [slot.competencyId, slot.notes]));
            return { success: true, text: JSON.stringify({ questions: inputs.targetSlots.map(makeQuestion) }) };
        };`);
    while (e.run("AppSession.loadSavedSession().blueprintSlots.some(slot => slot.status !== 'ACCEPTED')")) {
        await e.run('AgenticCoordinator.executeGenerateMicroBatch(AgenticCoordinator.activeSession, () => {})');
    }
    assert.equal(e.run('batches.every(batch => new Set(batch.map(slot => slot[0])).size === 1)'), true);
    e.run('const results = AgenticCoordinator.buildResultsSnapshotFromBlueprint();');
    assert.equal(e.run('results.length'), 6);
    assert.equal(e.run('new Set(results.map(result => result.competencyId)).size'), 6);
    e.run(`const reviewResults = results.slice(0, 2).map(result => ({ ...result, questions: result.questions.slice(0, 1) }));
        AppReviewSession.createSession(reviewResults);
        let capturedBatch;
        AIReviewer.buildBlindReviewBatchPrompt = batch => { capturedBatch = batch; throw new Error('stop before API'); };`);
    await assert.rejects(e.run("AIReviewer.runReviewSessionLoop('fake', reviewResults)"), /stop before API/);
    assert.equal(e.run('capturedBatch.length'), 1);
});

test('a 19-question merged group is rejected before TOS export even with 60 total items', () => {
    const e = engine();
    e.run(`start(); acceptAll(); const results = AgenticCoordinator.buildResultsSnapshotFromBlueprint();
        results[1].questions.push(...results[3].questions); results.splice(3, 1);`);
    assert.throws(() => e.run("AppLogic.generateTOSCSV(results, fixture.name, 'B')"), /coverage is incomplete/);
});

test('swapped labels, repeated IDs, reassigned questions, missing slots and modified hours are rejected', () => {
    for (const mutation of [
        "results[1].competency = results[3].competency",
        "results[1].competencyId = results[3].competencyId",
        "results[1].questions[0].competencyId = results[3].competencyId",
        "results[1].questions[0].slotId = results[0].questions[0].slotId",
        "results[1].hours = results[3].hours"
    ]) {
        const e = engine();
        e.run('start(); acceptAll(); const results = AgenticCoordinator.buildResultsSnapshotFromBlueprint(); ' + mutation);
        assert.throws(() => e.run('AgenticCoordinator.validateCompletedResultsSnapshot(results)'));
    }
});

test('a missing blueprint competency is rejected against the original roster before generation', () => {
    const e = engine();
    e.run("start(); AppSession.activeSession.blueprintSlots = AppSession.activeSession.blueprintSlots.filter(slot => slot.competencyIndex !== 1);");
    assert.throws(() => e.run('AppSession.validateBlueprintCoverage(AppSession.activeSession)'), /every selected competency/);
});

test('a colliding blueprint index cannot combine two different competency records', () => {
    const e = engine();
    e.run('start(); AppSession.activeSession.blueprintSlots[10].competencyIndex = 0;');
    assert.throws(() => e.run('AppSession.validateBlueprintCoverage(AppSession.activeSession)'), /identity/);
});

test('duplicate source IDs fail before any session replaces an existing saved draft', () => {
    const e = engine();
    e.run('start(); const originalId = AppSession.activeSession.sessionId; selected[1].id = selected[0].id;');
    assert.throws(() => e.run('start()'), /unique ID/);
    assert.equal(e.run('AppSession.loadSavedSession().sessionId === originalId'), true);
});

test('only a draft with the same subject, term, banks, IDs, notes and allocations can be reused', () => {
    const e = engine();
    e.run('start(); acceptAll(); const session = AppSession.activeSession;');
    assert.equal(e.run("AppSession.matchesSelectedCoverage(session, fixture, selected, 60, 'B', 'Term 2', scope)"), true);
    for (const mutation of [
        "selected[0].title += ' changed'",
        "selected[0].notes += ' changed'",
        "selected[0].hours = 9",
        "selected[0].bank = 'S2'",
        "fixture.id = 'another-subject'",
        "scope.termKey = 'T1'"
    ]) {
        const local = engine();
        local.run('start(); acceptAll(); const session = AppSession.activeSession; ' + mutation);
        assert.equal(local.run("AppSession.matchesSelectedCoverage(session, fixture, selected, 60, 'B', 'Term 2', scope)"), false);
    }
});

test('a round trip through saved storage retains the original roster independently of later subject edits', () => {
    const e = engine();
    e.run("start(); fixture.competencies[0].title = 'Changed later'; AppSession.loadSavedSession();");
    assert.equal(e.run("AppSession.validateBlueprintCoverage(AppSession.activeSession).length"), 6);
    assert.equal(e.run("AppSession.activeSession.competencyRoster.some(comp => comp.competencyTitle === 'Changed later')"), false);
});

test('legacy exams remain readable and exportable but cannot masquerade as verified drafts', () => {
    const e = engine();
    e.run("start(); delete AppSession.activeSession.competencyRoster;");
    assert.throws(() => e.run('AppSession.validateBlueprintCoverage(AppSession.activeSession)'), /no verified competency roster/);
    assert.equal(e.run("AppLogic.validateAssessmentCoverage([{ competency: 'Historical', questions: [] }]).verified"), false);
});

test('regeneration keeps every result group and the accepted replacement retains its competency identity', () => {
    const e = engine();
    e.run(`start(); acceptAll();
        const target = AppSession.activeSession.blueprintSlots[10];
        const replacement = makeQuestion(target);
        AppSession.commitUserSelectedRegenerationBatch([target], [replacement], [{ itemId: target.slotId, decision: 'KEEP' }]);
        const results = AppSession.finalizeAssessmentAssembly();`);
    assert.equal(e.run('results.length'), 6);
    assert.equal(e.run('results[1].questions[0].competencyId === results[1].competencyId'), true);
});

test('review fingerprints invalidate when competency ownership changes without changing any question text', () => {
    const e = engine();
    e.run('start(); acceptAll(); const results = AgenticCoordinator.buildResultsSnapshotFromBlueprint(); const before = generateContentFingerprint(results); results[0].competencyId = "changed";');
    assert.equal(e.run('before === generateContentFingerprint(results)'), false);
});
