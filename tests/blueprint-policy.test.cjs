const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function engine() {
    const data = new Map();
    const c = vm.createContext({ console, localStorage: {
        getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
        removeItem: key => data.delete(key)
    } });
    c.window = c;
    for (const file of ['app-logic.js', 'app-session.js', 'agentic-coordinator.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets', file), 'utf8'), c);
    }
    return {
        run: code => vm.runInContext(code, c),
        json: code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', c))
    };
}

for (const [category, expected] of [['A', [60, 30, 10]], ['B', [70, 20, 10]]]) {
    test(category + ' preserves the exact exam ratio and LOTS-to-HOTS order per competency', () => {
        const e = engine();
        e.run(`const comps = Array.from({ length: 5 }, (_, i) => ({
            id: String(i), title: 'Competency ' + i, hours: 1, cognitiveCeiling: 'Evaluating'
        }));
        const plan = AppSession.createBlueprint(comps, 100, '${category}');`);
        assert.deepEqual(e.json(`[
            plan.slots.filter(s => AppLogic.bloomLevels.indexOf(s.plannedBloomLevel) < 3).length,
            plan.slots.filter(s => s.plannedBloomLevel === 'Analyzing').length,
            plan.slots.filter(s => s.plannedBloomLevel === 'Evaluating').length
        ]`), expected);
        for (let i = 0; i < 5; i++) {
            const ranks = e.json(`plan.slots.filter(s => s.competencyIndex === ${i}).map(s => AppLogic.bloomLevels.indexOf(s.plannedBloomLevel))`);
            assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
            assert.equal(ranks[0], 0);
            assert.equal(ranks.at(-1), 4);
        }
    });
}

test('term coverage keeps S1, S2 and term-only bank order without changing within-bank order', () => {
    const e = engine();
    assert.deepEqual(e.json(`AppLogic.getAssessmentCompetencies({ competencies: [
        { id: 'extra1', bank: 'ADDITIONAL' }, { id: 's2a', bank: 'S2' },
        { id: 's1a', bank: 'S1' }, { id: 'extra2', bank: 'ADDITIONAL' },
        { id: 's1b', bank: 'S1' }, { id: 's2b', bank: 'S2' }
    ] }, 'T1', 'TERM').map(c => c.id)`), ['s1a', 's1b', 's2a', 's2b', 'extra1', 'extra2']);
});

test('ceilings constrain generation and redistribute weight only within permitted levels', () => {
    const e = engine();
    e.run(`const comps = [
        { title: 'Explain forces', hours: 1 },
        { title: 'Evaluate competing explanations', hours: 4 }
    ]; const plan = AppSession.createBlueprint(comps, 100, 'B');`);
    assert.ok(e.json('plan.slots.filter(s => s.competencyIndex === 0).map(s => s.plannedBloomLevel)')
        .every(level => ['Remembering', 'Understanding'].includes(level)));
    const rememberingOnly = e.json(`AppSession.createBlueprint([{ title: 'Identify facts', hours: 1 }], 20, 'B').slots`);
    assert.equal(rememberingOnly.length, 20);
    assert.ok(rememberingOnly.every(slot => slot.plannedBloomLevel === 'Remembering'));
    assert.equal(e.run("AppLogic.getCompetencyCeiling({ title: 'Explain forces', cognitiveCeiling: 'Analyzing' })"), 'Analyzing');
});

test('rounding always preserves total count and rejects conflicting explicit allocations', () => {
    const e = engine();
    for (const n of [1, 3, 7, 13, 23, 53]) {
        assert.equal(e.run(`AppSession.createBlueprint([{ title: 'Evaluate choices', hours: 1 }], ${n}, 'B').slots.length`), n);
    }
    assert.throws(() => e.run(`AppSession.createBlueprint([{
        title: 'Evaluate choices', hours: 1, bloomAllocations: { Remembering: 20 }
    }], 20, 'B')`), /do not match/);
});

test('generation rejects wrong cognitive levels rather than changing their label', async () => {
    const e = engine();
    e.run(`
        const session = AgenticCoordinator.createSession({ name: 'Science' },
            [{ id: 'evaluate', title: 'Evaluate choices', hours: 1 }], 10, 'B', 'Exam', { apiKey: 'fake' });
        callGenerateMCQMicroBatch = async () => ({ success: true, text: JSON.stringify({
            questions: [{ question: 'A question', options: ['A', 'B', 'C', 'D'],
                answer_index: 0, cognitive_level: 'Evaluating' }]
        }) });
    `);
    for (let attempt = 0; attempt < 2; attempt++) {
        await e.run('AgenticCoordinator.executeGenerateMicroBatch(AgenticCoordinator.activeSession, () => {})');
    }
    await assert.rejects(e.run('AgenticCoordinator.executeGenerateMicroBatch(AgenticCoordinator.activeSession, () => {})'), /three times/);
    assert.equal(e.run("AppSession.activeSession.blueprintSlots.filter(s => s.status === 'ACCEPTED').length"), 0);
});

test('identically named competencies remain separate and in blueprint order', () => {
    const e = engine();
    e.run(`
        AgenticCoordinator.createSession({ name: 'Science' }, [
            { id: 's1', title: 'Evaluate choices', hours: 1 },
            { id: 's2', title: 'Evaluate choices', hours: 1 }
        ], 20, 'B', 'Exam', { apiKey: 'fake' });
        AppSession.activeSession.blueprintSlots.forEach(slot => {
            slot.status = 'ACCEPTED'; slot.acceptedQuestion = AppSession.bindQuestionToSlot({ cognitive_level: slot.plannedBloomLevel }, slot);
        });
        AppSession.saveSession();
    `);
    assert.deepEqual(e.json('AgenticCoordinator.buildResultsSnapshotFromBlueprint().map(section => section.competencyId)'), ['s1', 's2']);
});
