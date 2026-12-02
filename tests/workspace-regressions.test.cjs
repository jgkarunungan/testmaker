const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const inlineScript = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).find(script => script.includes('function loadAndMigrateState'));
const appScript = inlineScript.slice(0, inlineScript.indexOf('// Initial Render'));

function harness(saved = {}) {
    const data = new Map(Object.entries(saved));
    const elements = new Map();
    const alerts = [];
    const errors = [];
    const sessions = [];
    const node = () => ({
        value: '', checked: false, innerText: '', innerHTML: '', style: {},
        classList: { add() {}, remove() {} }, appendChild() {}, replaceChildren() {}, focus() {}
    });
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        localStorage: {
            getItem(key) { return data.has(key) ? data.get(key) : null; },
            setItem(key, value) { data.set(key, String(value)); },
            removeItem(key) { data.delete(key); }
        },
        document: {
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, node());
                return elements.get(id);
            },
            createElement: node, addEventListener() {}
        },
        alert(message) { alerts.push(message); }, setTimeout() {},
        Event: class {}, URL, Blob,
        captureSession(args) { sessions.push(args); }
    });
    context.window = context;
    for (const file of ['app-logic.js', 'app-session.js', 'agentic-coordinator.js']) {
        vm.runInContext(fs.readFileSync(path.join(root, 'assets', file), 'utf8'), context);
    }
    vm.runInContext(appScript, context);
    context.captureStorageError = message => errors.push(message);
    vm.runInContext(`
        showStorageError = captureStorageError;
        renderSubjects = renderSubjectDashboard = renderSubjectWorkspace = renderSchoolYears =
            renderHistory = renderTermTabs = renderCompetencies = updateUIFromState =
            checkAndRenderResumeBanner = openGenerationDashboardModal = () => {};
        runGenerationSessionLoop = async () => {};
        showResults = () => {};
        const originalCreateSession = AppSession.createSession;
        AppSession.createSession = function(...args) {
            captureSession(args);
            return originalCreateSession.apply(this, args);
        };
        AgenticCoordinator.runCoordinatorLoop = async () => {
            AppSession.activeSession.blueprintSlots.forEach(slot => {
                slot.status = 'ACCEPTED';
                slot.acceptedQuestion = AppSession.bindQuestionToSlot({ stem: slot.slotId }, slot);
            });
            AppSession.saveSession();
            AgenticCoordinator.activeSession.stepState = 'COMPLETED';
        };
    `, context);
    return {
        data, elements, alerts, errors, sessions, context,
        run: code => vm.runInContext(code, context),
        json: code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', context))
    };
}

function subjectFixture() {
    return {
        id: 'subject', name: 'Science', schoolYearId: 'sy-2026-2027',
        configuredTerms: ['T1', 'T2'], assessmentBoxes: { T1: ['S1', 'S2', 'TERM'], T2: ['TERM'] },
        assessmentItemCounts: { T2: { TERM: 37 } },
        competencies: [
            { id: 't1', bank: 'S1', term: 'T1', hours: 1 },
            { id: 's1', title: 'Explain forces', bank: 'S1', term: 'T2', hours: 2, targetS1: false },
            { id: 's2', title: 'Analyze motion', bank: 'S2', term: 'T2', hours: 3, targetS2: false },
            { id: 'extra', title: 'Evaluate choices', bank: 'ADDITIONAL', term: 'T2', hours: 4 },
            { id: 'legacy', title: 'Identify tools', bank: 'UNASSIGNED', term: 'T2', hours: 5 }
        ]
    };
}

function withSubject() {
    const h = harness({ testmaker_state: JSON.stringify([subjectFixture()]) });
    h.run('loadAndMigrateState(); state.apiKey = "test-key";');
    return h;
}

test('all application scripts parse', () => {
    new vm.Script(inlineScript);
    for (const file of fs.readdirSync(path.join(root, 'assets')).filter(file => file.endsWith('.js'))) {
        new vm.Script(fs.readFileSync(path.join(root, 'assets', file), 'utf8'), { filename: file });
    }
});

test('term exam generation follows configured coverage in the selected term', async () => {
    const h = withSubject();
    h.run(`
        state.subjects[0].termExamSources.T2 = {
            includeS1: true, includeS2: true, includeAdditional: true, includeUnassigned: false
        };
        generateAssessmentFromBox('subject', 'T2', 'TERM');
    `);
    assert.equal(h.elements.get('total-items').value, 37);
    assert.match(h.elements.get('setup-modal-scope-text').innerText, /3 Competencies \(9 Teaching Hours\)/);
    assert.match(h.run("renderAssessmentBoxCard(state.subjects[0], 'T2', 'TERM').innerHTML"), /Coverage: 3 Comps \(9 Hours\)/);
    // Confirmation must retain the box context even if the global term changes.
    h.run('state.currentTerm = "T1";');
    await h.run('handleAgenticAssessmentGeneration()');
    assert.deepEqual(Array.from(h.sessions[0][1], comp => comp.id), ['s1', 's2', 'extra']);
    assert.equal(h.sessions[0][2], 37);
    assert.deepEqual(h.alerts, []);
});

test('every coverage combination selects each included competency once', () => {
    const h = withSubject();
    for (let mask = 0; mask < 16; mask++) {
        const sources = {
            includeS1: !!(mask & 1), includeS2: !!(mask & 2),
            includeAdditional: !!(mask & 4), includeUnassigned: !!(mask & 8)
        };
        const expected = ['s1', 's2', 'extra', 'legacy'].filter((id, index) => mask & (1 << index));
        assert.deepEqual(h.json(`AppLogic.getAssessmentCompetencies(state.subjects[0], 'T2', 'TERM', ${JSON.stringify(sources)}).map(c => c.id)`), expected);
    }
});

for (const bank of ['S1', 'S2']) {
    test(bank + ' generation uses the competency bank despite stale legacy flags', async () => {
        const h = withSubject();
        h.run(`generateAssessmentFromBox('subject', 'T2', '${bank}')`);
        await h.run('handleAgenticAssessmentGeneration()');
        assert.deepEqual(Array.from(h.sessions[0][1], comp => comp.id), [bank.toLowerCase()]);
        h.elements.get('exam-target').value = bank;
        await h.run('generateTest()');
        assert.deepEqual(Array.from(h.sessions[1][1], comp => comp.id), [bank.toLowerCase()]);
    });
}

test('an empty coverage selection stops generation with a coverage-specific message', async () => {
    const h = withSubject();
    h.run(`
        state.subjects[0].termExamSources.T2 = {};
        generateAssessmentFromBox('subject', 'T2', 'TERM');
    `);
    await h.run('handleAgenticAssessmentGeneration()');
    assert.equal(h.sessions.length, 0);
    assert.match(h.alerts[0], /Configure Coverage/);
});

test('invalid item counts and missing API keys stop before creating a session', async () => {
    const h = withSubject();
    h.run("generateAssessmentFromBox('subject', 'T2', 'TERM')");
    for (const count of ['0', '-2', '1.5', '101', '']) {
        h.elements.get('total-items').value = count;
        await h.run('handleAgenticAssessmentGeneration()');
    }
    assert.equal(h.sessions.length, 0);
    h.elements.get('total-items').value = '20';
    h.run('state.apiKey = ""; openSystemPrompt = () => {};');
    await h.run('handleAgenticAssessmentGeneration()');
    assert.equal(h.sessions.length, 0);
    assert.match(h.alerts.at(-1), /API Key/);
});

test('legacy TERM competencies migrate to additional coverage without data loss', () => {
    const sub = subjectFixture();
    sub.competencies.push({ id: 'old-term', bank: 'TERM', term: 'T2', hours: 2, notes: 'Keep me' });
    const h = harness({ testmaker_state: JSON.stringify([sub]) });
    h.run('loadAndMigrateState()');
    assert.equal(h.run('state.subjects[0].competencies.at(-1).bank'), 'ADDITIONAL');
    assert.equal(h.run('state.subjects[0].competencies.at(-1).notes'), 'Keep me');
    assert.ok(h.json("AppLogic.getAssessmentCompetencies(state.subjects[0], 'T2', 'TERM').map(c => c.id)").includes('old-term'));
});

test('legacy competency assigned to both summatives is selected once for a term exam', () => {
    const h = harness();
    assert.equal(h.run(`AppLogic.getAssessmentCompetencies({
        competencies: [{ targetS1: true, targetS2: true }]
    }, 'T1', 'TERM').length`), 1);
});

test('deleted presets stay deleted after a full reload, including deleting the last subject', () => {
    const h = harness();
    h.run('loadAndMigrateState()');
    for (const id of h.json('state.subjects.map(sub => sub.id)')) {
        h.run(`pendingDeleteSubjectId = ${JSON.stringify(id)}; executePermanentDeleteSubject();`);
    }
    const reload = harness(Object.fromEntries(h.data));
    reload.run('loadAndMigrateState()');
    assert.deepEqual(reload.json('state.subjects'), []);
    assert.equal(reload.data.get('testmaker_current_subject'), undefined);
});

test('deletion survives a failed workspace write and a stale tab save', () => {
    const h = withSubject();
    const staleWorkspace = h.data.get('testmaker_state');
    const originalWrite = h.context.localStorage.setItem;
    h.context.localStorage.setItem = (key, value) => {
        if (key === 'testmaker_state') throw new Error('Quota exceeded');
        originalWrite(key, value);
    };
    h.run('pendingDeleteSubjectId = "subject"; executePermanentDeleteSubject();');
    assert.deepEqual(h.json('state.subjects'), []);
    assert.equal(h.data.get('testmaker_state'), staleWorkspace);
    const reload = harness(Object.fromEntries(h.data));
    reload.run('loadAndMigrateState()');
    assert.deepEqual(reload.json('state.subjects'), []);
    // A tab with an older in-memory copy also must not re-save the deleted subject.
    reload.run(`state.subjects = ${staleWorkspace}; saveToLocalStorage();`);
    assert.deepEqual(JSON.parse(reload.data.get('testmaker_state')), []);
});

test('deletion survives recovery from a backup containing the deleted preset', () => {
    const h = withSubject();
    h.run('pendingDeleteSubjectId = "subject"; executePermanentDeleteSubject();');
    h.data.delete('testmaker_state');
    h.data.set('testmaker_pre_import_backup', JSON.stringify({ subjects: [subjectFixture()] }));
    const reload = harness(Object.fromEntries(h.data));
    reload.run('loadAndMigrateState()');
    assert.deepEqual(reload.json('state.subjects'), []);
});

test('storage rejecting the deletion leaves the subject visible and reports the failure', () => {
    const h = withSubject();
    h.context.localStorage.setItem = () => { throw new Error('Storage unavailable'); };
    h.run('pendingDeleteSubjectId = "subject"; executePermanentDeleteSubject();');
    assert.equal(h.run('state.subjects.length'), 1);
    assert.match(h.errors.at(-1), /Subject was not deleted/);
    assert.equal(h.run('pendingDeleteSubjectId'), 'subject');
});

test('deletion preserves other subjects and saved exam history by default', () => {
    const h = withSubject();
    h.run(`
        state.subjects.push({ id: 'other', name: 'Other', schoolYearId: state.currentSchoolYearId, competencies: [] });
        state.history = [{ id: 1, subjectName: 'Science', timestamp: 'today', data: [] }];
        pendingDeleteSubjectId = 'subject'; executePermanentDeleteSubject();
    `);
    assert.deepEqual(h.json('state.subjects.map(sub => sub.id)'), ['other']);
    assert.equal(h.run('state.history.length'), 1);
});

test('an explicit workspace import can restore a deliberately deleted subject', () => {
    const h = withSubject();
    h.run('pendingDeleteSubjectId = "subject"; executePermanentDeleteSubject();');
    h.elements.set('import-mode-replace', { checked: true });
    h.run(`pendingImportRawData = { subjects: [${JSON.stringify(subjectFixture())}] }; confirmExecuteImport();`);
    const reload = harness(Object.fromEntries(h.data));
    reload.run('loadAndMigrateState()');
    assert.deepEqual(reload.json('state.subjects.map(sub => sub.id)'), ['subject']);
});

test('malformed workspace data is not replaced by a stale backup or defaults', () => {
    for (const saved of ['{broken', '{}', 'null', '']) {
        const h = harness({
            testmaker_state: saved,
            testmaker_pre_import_backup: JSON.stringify({ subjects: [subjectFixture()] })
        });
        h.run('loadAndMigrateState()');
        assert.equal(h.data.get('testmaker_state'), saved);
        assert.deepEqual(h.json('state.subjects'), []);
    }
});
