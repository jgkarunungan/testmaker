// Runs the real static page in an isolated Edge profile; no dependencies or live API calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

async function main() {
    const edgePath = process.env.TESTMAKER_BROWSER || [
        path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
        path.join(process.env.PROGRAMFILES || '', 'Microsoft/Edge/Application/msedge.exe')
    ].find(candidate => fs.existsSync(candidate));
    assert.ok(edgePath, 'Set TESTMAKER_BROWSER to a Chromium browser executable.');
    const root = path.resolve(__dirname, '..');
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'testmaker-smoke-'));
    const server = http.createServer((req, res) => {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
            res.writeHead(404).end();
            return;
        }
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/html');
        res.end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = spawn(edgePath, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
    ], { stdio: 'ignore' });
    let socket;
    try {
        const portFile = path.join(profile, 'DevToolsActivePort');
        for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await delay(100);
        assert.ok(fs.existsSync(portFile), 'Browser debugging port started.');
        const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
        const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        const tab = tabs.find(item => item.type === 'page');
        socket = new WebSocket(tab.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        let nextId = 0;
        const pending = new Map();
        const pageErrors = [];
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            if (message.method === 'Runtime.exceptionThrown') {
                pageErrors.push(message.params.exceptionDetails.text + ': ' +
                    (message.params.exceptionDetails.exception?.description || ''));
            }
            if (pending.has(message.id)) {
                const { resolve, reject } = pending.get(message.id);
                pending.delete(message.id);
                if (message.error) reject(new Error(JSON.stringify(message.error)));
                else resolve(message.result);
            }
        });
        function send(method, params = {}) {
            return new Promise((resolve, reject) => {
                const id = ++nextId;
                pending.set(id, { resolve, reject });
                socket.send(JSON.stringify({ id, method, params }));
            });
        }
        async function evaluate(expression) {
            const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
            if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
            return result.result.value;
        }
        await send('Runtime.enable');
        await send('Network.enable');
        await send('Network.setBlockedURLs', { urls: [
            '*://cdn.tailwindcss.com/*', '*://cdnjs.cloudflare.com/*', '*://fonts.googleapis.com/*',
            '*://www.gstatic.com/firebasejs/*', '*://identitytoolkit.googleapis.com/*',
            '*://firestore.googleapis.com/*', '*://securetoken.googleapis.com/*'
        ] });
        const pageUrl = 'http://127.0.0.1:' + server.address().port + '/';
        async function reload() {
            await send('Page.navigate', { url: pageUrl + '?smoke=' + Date.now() });
            for (let i = 0; i < 100; i++) {
                try {
                    if (await evaluate('document.readyState === "complete" && typeof APP_VERSION !== "undefined"')) return;
                } catch {}
                await delay(100);
            }
            throw new Error('Page did not finish initializing.');
        }
        await reload();
        assert.equal(await evaluate('APP_VERSION'), 'v1.7.0');
        assert.deepEqual(pageErrors, []);
        const presetId = await evaluate('state.subjects[0].id');
        await evaluate(`
            document.querySelector('#subject-cards-grid button[title="Delete Subject"]').click();
            document.getElementById('delete-confirm-input').value = 'delete';
            document.getElementById('delete-confirm-input').dispatchEvent(new Event('input'));
            document.getElementById('delete-sub-confirm-btn').click();
        `);
        assert.equal(await evaluate('state.subjects.some(sub => sub.id === ' + JSON.stringify(presetId) + ')'), false);
        await reload();
        assert.equal(await evaluate('state.subjects.some(sub => sub.id === ' + JSON.stringify(presetId) + ')'), false);
        console.log('PASS: real delete controls and a complete page reload preserve preset deletion.');

        await evaluate(`
            window.curriculumAlerts=[];
            window.alert=message=>curriculumAlerts.push(message);
            window.legacySubjects=JSON.stringify(state.subjects);
            document.querySelector('button[onclick="addSubject()"]').click();
        `);
        assert.equal(await evaluate("document.getElementById('new-subject-details').disabled"),true);
        assert.equal(await evaluate("document.getElementById('create-subject-btn').disabled"),true);
        await evaluate("confirmAddSubject()");
        assert.equal(await evaluate('JSON.stringify(state.subjects)===legacySubjects'),true);
        await evaluate(`
            document.getElementById('new-subject-curriculum').value='trimester';
            document.getElementById('new-subject-curriculum').dispatchEvent(new Event('change'));
        `);
        assert.deepEqual(await evaluate("Array.from(document.getElementById('new-subject-initial-term').options,o=>o.value)"),['T1','T2','T3']);
        assert.equal(await evaluate("document.getElementById('new-subject-grade').value"),'Grade 11');
        await evaluate(`
            document.getElementById('new-subject-name').value='Three-term Science';
            document.getElementById('new-subject-initial-term').value='T2';
            document.getElementById('create-subject-btn').click();
            window.trimesterSubjectId=state.currentSubjectId;
            addTermBox();addTermBox();
        `);
        assert.deepEqual(await evaluate('state.subjects.find(s=>s.id===trimesterSubjectId).configuredTerms'),['T1','T2','T3']);
        assert.equal(await evaluate("document.getElementById('add-term-btn').disabled"),true);
        await evaluate(`
            addSubject();
            document.getElementById('new-subject-curriculum').value='semester-quarterly';
            document.getElementById('new-subject-curriculum').dispatchEvent(new Event('change'));
        `);
        assert.deepEqual(await evaluate("Array.from(document.getElementById('new-subject-initial-term').options,o=>o.value)"),['Q1','Q2','Q3','Q4']);
        assert.equal(await evaluate("document.getElementById('new-subject-grade').value"),'Grade 12');
        await evaluate(`
            document.getElementById('new-subject-name').value='Semester Science';
            document.getElementById('new-subject-initial-term').value='Q4';
            document.getElementById('create-subject-btn').click();
            window.semesterSubjectId=state.currentSubjectId;
            document.getElementById('add-term-btn').click();
            openAddTermModal();
        `);
        assert.deepEqual(await evaluate("Array.from(document.getElementById('unconfigured-term-select').options,o=>o.value)"),['Q2','Q3']);
        await evaluate(`
            document.getElementById('unconfigured-term-select').value='Q3';confirmAddTerm();
            addTermBox();
            var semester=state.subjects.find(s=>s.id===semesterSubjectId);
            semester.competencies=['Q1','Q2','Q3','Q4'].flatMap(term=>['S1','S2','ADDITIONAL'].map(bank=>({
                id:term+'-'+bank,title:'Explain forces',hours:1,term,bank,schoolYearId:semester.schoolYearId
            })));
            semester.assessmentBoxes=Object.fromEntries(semester.configuredTerms.map(term=>[term,['S1','S2','TERM']]));
            saveToLocalStorage();renderSubjectWorkspace();
        `);
        assert.deepEqual(await evaluate('state.subjects.find(s=>s.id===semesterSubjectId).configuredTerms'),['Q1','Q2','Q3','Q4']);
        assert.equal(await evaluate("document.getElementById('add-term-btn').disabled"),true);
        assert.match(await evaluate("document.getElementById('term-boxes-container').textContent"),/1st Semester — Midterm \(Q1\)/);
        assert.match(await evaluate("document.getElementById('term-boxes-container').textContent"),/2nd Semester — Final \(Q4\)/);
        await evaluate('addTermBox()');
        assert.match(await evaluate('curriculumAlerts.at(-1)'),/already configured/);
        assert.deepEqual(await evaluate(`['Q1','Q2','Q3','Q4'].map(key=>AppLogic.getAssessmentCompetencies(semester,key,'TERM').map(c=>c.id))`),
            ['Q1','Q2','Q3','Q4'].map(key=>['S1','S2','ADDITIONAL'].map(bank=>key+'-'+bank)));
        await evaluate(`
            generateAssessmentFromBox(semesterSubjectId,'Q4','TERM');
            openManageCompetenciesModal(semesterSubjectId,'Q4','ADDITIONAL');
        `);
        assert.match(await evaluate("document.getElementById('modal-bank-subtitle').textContent"),/Final Examination.*2nd Semester/);
        assert.match(await evaluate("document.getElementById('exam-title').value"),/Final Examination.*2nd Semester.*Q4/);
        await evaluate(`
            closeManageCompetenciesModal();
            closeAssessmentSetupModal();
            window.quarterSession=AppSession.createSession(semester,AppLogic.getAssessmentCompetencies(semester,'Q4','TERM'),
                12,'A',document.getElementById('exam-title').value,'manual','low',{termKey:'Q4',target:'TERM'});
            window.quarterMetadata=AppSession.getResultMetadata(quarterSession,0);
        `);
        assert.equal(await evaluate('quarterMetadata.curriculumModel'),'semester-quarterly');
        assert.deepEqual(await evaluate('quarterMetadata.assessmentRoster.map(c=>c.term)'),['Q4','Q4','Q4']);
        assert.equal(await evaluate('ExamDocx.profile(quarterMetadata).grade'),'GRADE 12');
        assert.equal(await evaluate('ExamDocx.profile(quarterMetadata).heading'),'SECOND SEMESTER FINAL EXAMINATION IN');
        const semesterId=await evaluate('semesterSubjectId');
        const trimesterId=await evaluate('trimesterSubjectId');
        await reload();
        assert.equal(await evaluate('state.subjects.find(s=>s.id==='+JSON.stringify(semesterId)+').curriculumModel'),'semester-quarterly');
        assert.deepEqual(await evaluate('state.subjects.find(s=>s.id==='+JSON.stringify(semesterId)+').configuredTerms'),['Q1','Q2','Q3','Q4']);
        assert.equal(await evaluate('state.subjects.find(s=>s.id==='+JSON.stringify(trimesterId)+').curriculumModel'),'trimester');
        assert.deepEqual(await evaluate('AppLogic.getAcademicPeriods({gradeLevel:"Grade 12"}).map(p=>p.key)'),['T1','T2','T3']);
        assert.deepEqual(pageErrors,[]);
        console.log('PASS: curriculum choice is required before subject creation; both models retain their periods after reload, quarterly coverage stays isolated, and Grade 12 export metadata uses the correct semester and exam.');

        await evaluate(`
            state.subjects = [{
                id: 'smoke', name: 'Science', schoolYearId: state.currentSchoolYearId,
                configuredTerms: ['T2'], assessmentBoxes: { T2: ['S1', 'S2', 'TERM'] },
                assessmentItemCounts: { T2: { TERM: 32 } },
                termExamSources: { T2: { includeS1: true, includeS2: true, includeAdditional: false, includeUnassigned: false } },
                competencies: [
                    { id: 's1', title: 'Explain forces', hours: 2, term: 'T2', bank: 'S1' },
                    { id: 's2', title: 'Analyze motion', hours: 3, term: 'T2', bank: 'S2' }
                ]
            }];
            state.currentSubjectId = 'smoke';
            state.currentTerm = 'T2';
            saveToLocalStorage();
        `);
        await reload();
        await evaluate(`
            state.apiKey = 'smoke-test-key';
            selectSubject('smoke');
            window.smokeSession = null;
            window.smokeAlerts = [];
            window.alert = message => smokeAlerts.push(message);
            const originalSetupCreate = AgenticCoordinator.createSession;
            AgenticCoordinator.createSession = function(subject, comps, count, ...args) {
                smokeSession = { subject: subject.id, ids: comps.map(c => c.id), count };
                return originalSetupCreate.call(this, subject, comps, count, ...args);
            };
            AgenticCoordinator.runCoordinatorLoop = async () => {
                AppSession.activeSession.blueprintSlots.forEach(slot => {
                    slot.status = 'ACCEPTED';
                    slot.acceptedQuestion = AppSession.bindQuestionToSlot({
                        stimulus: 'A brief context.', stem: 'Question ' + slot.slotId,
                        options: ['First', 'Second', 'Third', 'Fourth'], answer_index: 0,
                        cognitive_level: slot.plannedBloomLevel, rationale: 'Explanation'
                    }, slot);
                });
                AppSession.saveSession();
                AgenticCoordinator.activeSession.stepState = 'COMPLETED';
            };
            document.querySelector('button[onclick*="generateAssessmentFromBox"][onclick*="TERM"]').click();
        `);
        assert.equal(await evaluate("document.getElementById('total-items').value"), '32');
        assert.match(await evaluate("document.getElementById('setup-modal-scope-text').innerText"), /2 Competencies \(5 Teaching Hours\)/);
        await evaluate("document.querySelector('button[onclick=\"closeAssessmentSetupModal(); handleAgenticAssessmentGeneration()\"]').click()");
        assert.deepEqual(await evaluate('smokeSession'), { subject: 'smoke', ids: ['s1', 's2'], count: 32 });
        assert.deepEqual(await evaluate('smokeAlerts'), []);
        assert.deepEqual(pageErrors, []);
        console.log('PASS: full page loads scripts, restores competencies, previews coverage, and passes the selected scope and 32 items to generation.');


        // Exercise the new primary workflow through the real controls with no key or network.
        await evaluate(`
            closeResults();
            state.apiKey = '';
            window.smokeSession = null;
            window.fetch = async () => { throw new Error('Unexpected network request in manual workflow'); };
            generateAssessmentFromBox('smoke', 'T2', 'TERM');
            document.querySelector('button[onclick="confirmAndGenerateAssessment()"]').click();
            window.makePromptQuestion = slot => ({
                slotId: slot.slotId, stimulus: 'A brief classroom context.',
                stem: 'Which conclusion fits ' + slot.slotId + '?',
                options: ['First', 'Second', 'Third', 'Fourth'], answer_index: 0,
                cognitive_level: slot.plannedBloomLevel, rationale: 'PRIVATE_RATIONALE_SENTINEL'
            });
            window.importPromptReply = entries => {
                const workflow = PromptWorkflow.active;
                document.getElementById('chatgpt-response-text').value = JSON.stringify({
                    packetId: PromptWorkflow.packetId(workflow), stage: workflow.stage,
                    [workflow.stage === 'generate' || workflow.stage === 'repair' ? 'questions' : 'reviews']: entries,
                    exam_issues: []
                });
                document.getElementById('chatgpt-import-response').click();
            };
            window.makePromptReview = slot => ({
                slotId: slot.slotId, best_answer_index: slot.acceptedQuestion.answer_index,
                assessed_level: slot.plannedBloomLevel, unique_answer: true, verdict: 'KEEP',
                reason: 'Independent solution supports this answer.'
            });
            importPromptReply([makePromptQuestion(PromptWorkflow.targets(PromptWorkflow.active)[0])]);
            PromptWorkflowUI.close();
            PromptWorkflowUI.resume();
        `);
        assert.equal(await evaluate("document.getElementById('assessment-setup-modal').classList.contains('hidden')"), true);
        assert.equal(await evaluate('PromptWorkflow.targets(PromptWorkflow.active).length'), 31);
        assert.equal(await evaluate('smokeSession'), null);
        await evaluate('importPromptReply(PromptWorkflow.targets(PromptWorkflow.active).map(makePromptQuestion))');
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'blind_review');
        assert.equal(await evaluate("document.getElementById('chatgpt-prompt-text').value.includes('PRIVATE_RATIONALE_SENTINEL')"), false);
        await evaluate(`
            const independentReviews = PromptWorkflow.targets(PromptWorkflow.active).map(makePromptReview);
            independentReviews[0].best_answer_index = 1;
            importPromptReply(independentReviews);
        `);
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'repair');
        assert.equal(await evaluate('PromptWorkflow.targets(PromptWorkflow.active).length'), 1);
        await evaluate('importPromptReply(PromptWorkflow.targets(PromptWorkflow.active).map(makePromptQuestion))');
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'blind_review');
        await evaluate('importPromptReply(PromptWorkflow.targets(PromptWorkflow.active).map(makePromptReview))');
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'verification');
        await evaluate('importPromptReply(PromptWorkflow.targets(PromptWorkflow.active).map(makePromptReview))');
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'ready');
        assert.equal(await evaluate("document.getElementById('chatgpt-save-exam').hidden"), false);
        await evaluate("document.getElementById('chatgpt-save-exam').click()");
        assert.equal(await evaluate('lastGeneratedResults.length'), 2);
        assert.equal(await evaluate('state.history[0].data[0].manualPromptWorkflow'), true);
        assert.equal(await evaluate('smokeSession'), null);
        await evaluate(`
            AIReviewer.updateRegenerationSelection(lastGeneratedResults[0].questions[0].slotId, true);
            document.getElementById('exam-regenerate-selected-btn').click();
        `);
        assert.equal(await evaluate('PromptWorkflow.active.stage'), 'repair');
        assert.equal(await evaluate('PromptWorkflow.targets(PromptWorkflow.active).length'), 1);
        assert.equal(await evaluate('smokeSession'), null);
        assert.deepEqual(pageErrors, []);
        console.log('PASS: keyless prompt generation, partial import/resume, blind review, targeted repair, verification, history and selected-item prompt regeneration.');

        // Reload restores the real coordinator. Only the remote AI response is mocked.
        await reload();
        await evaluate(`
            state.apiKey = 'smoke-test-key';
            state.subjects[0].competencies[0].hours = 5;
            state.subjects[0].competencies.forEach(comp => { comp.cognitiveCeiling = 'Evaluating'; });
            state.subjects[0].competencies[1].hours = 1;
            state.subjects[0].assessmentItemCounts.T2.TERM = 6;
            const originalCreateSession = AgenticCoordinator.createSession;
            window.makeSmokeQuestion = text => ({
                stimulus: 'A brief classroom context.', stem: text, question: text,
                options: ['First', 'Second', 'Third', 'Fourth'],
                answer_index: 0, cognitive_level: 'Remembering', rationale: 'Explanation'
            });
            AgenticCoordinator.createSession = function(...args) {
                const session = originalCreateSession.apply(this, args);
                AppSession.activeSession.blueprintSlots.forEach((slot, index) => {
                    slot.acceptedQuestion = AppSession.bindQuestionToSlot(makeSmokeQuestion('Original ' + index), slot);
                    slot.status = 'ACCEPTED';
                });
                AppSession.saveSession();
                AppReviewSession.createSession(this.buildResultsSnapshotFromBlueprint(), { selectedModel: state.selectedModel });
                session.reviewReport = { itemReports: [{
                    itemId: 'c1-q0', competency: 'Analyze motion', finalStatus: 'IMPROVE', autoRepairEligible: true,
                    issues: [{ criterion: 'Clarity', severity: 'MAJOR', explanation: 'Clarify the question' }]
                }] };
                return session;
            };
            callRefineSingleMCQ = () => new Promise(resolve => { window.releaseSmokeRepair = resolve; });
            AIReviewer.reviewAssessment = async (snapshot, options) => {
                options.onProgress(1, 6, 6);
                return { itemReports: [] };
            };
            AIReviewer.performExaminationWideChecks = () => [];
            AIReviewer.renderReviewReportUI = () => {};
            window.smokeAlerts = [];
            window.alert = message => smokeAlerts.push(message);
            generateAssessmentFromBox('smoke', 'T2', 'TERM');
            window.smokeRepairRun = handleAgenticAssessmentGeneration();
            true;
        `);
        assert.match(await evaluate("document.getElementById('agentic-log-feed').innerText"),
            /Repair 1[/]1 — question 6, attempt 1[/]3/);
        assert.match(await evaluate("document.getElementById('agentic-status-message').innerText"),
            /requesting AI revision/);
        assert.equal(await evaluate("document.getElementById('agentic-progress-bar').style.width"), '0%');
        await evaluate(`
            releaseSmokeRepair({ success: true, text: JSON.stringify(makeSmokeQuestion('Repaired sixth question')) });
            smokeRepairRun;
        `);
        const repairLog = await evaluate("document.getElementById('agentic-log-feed').innerText");
        assert.match(repairLog, /REPAIR_SAVED/);
        assert.match(repairLog, /quality re-review pending/);
        assert.match(repairLog, /Reviewing questions 1–6 of 6/);
        assert.equal(await evaluate('AppSession.activeSession.blueprintSlots[5].acceptedQuestion.question'), 'Repaired sixth question');
        assert.equal(await evaluate('AppSession.activeSession.blueprintSlots[2].acceptedQuestion.question'), 'Original 2');
        assert.deepEqual(await evaluate('smokeAlerts'), []);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(await evaluate(`(() => {
            const element = document.querySelector('#results-content [data-field="stem"]');
            const styles = getComputedStyle(element);
            return [styles.color, styles.backgroundColor];
        })()`), ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
        await evaluate(`(async () => {
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: async text => { window.smokeCopiedAiken = text; } }
            });
            await copyToClipboard();
        })()`);
        const copiedAiken = await evaluate('smokeCopiedAiken');
        assert.ok(copiedAiken.includes('A brief classroom context. Original 0\nA. First\nB. Second\nC. Third\nD. Fourth\nANSWER: A'));
        assert.deepEqual(await evaluate('smokeAlerts'), ['Copied to clipboard in Aiken Format!']);
        assert.deepEqual(pageErrors, []);
        console.log('PASS: repair progress, black-and-white exam output, and Aiken copying with stimulus and stem.');
    } finally {
        if (socket) socket.close();
        browser.kill();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await delay(500);
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
