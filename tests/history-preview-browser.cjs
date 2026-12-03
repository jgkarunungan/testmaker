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
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'testmaker-docx-'));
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


        await evaluate(`
            window.previewAlerts=[];
            window.alert=message=>previewAlerts.push(message);
            window.savedExam=[{competency:'Synced competency',hours:7,questions:[{
                stimulus:'A community examined its records.',stem:'Which conclusion follows?',
                options:['First','Second','Third','Fourth'],answer_index:1,
                cognitive_level:'Understanding',rationale:'Saved explanation'
            }]}];
            state.history=[{id:'cloud-1',subjectName:'History',category:'A',
                data:{exportType:'full_assessment',data:{data:structuredClone(savedExam)}}}];
            renderHistory();
            document.querySelector('#history-list button').click();
        `);
        assert.equal(await evaluate("document.getElementById('results-modal').classList.contains('hidden')"),false);
        assert.match(await evaluate("document.getElementById('results-content').innerText"),/Which conclusion follows/);
        assert.equal(await evaluate('lastGeneratedResults[0].questions[0].answer_index'),1);
        assert.equal(await evaluate('state.history[0].data.length'),1);
        assert.match(await evaluate("document.getElementById('history-list').innerText"),/1 Comps/);
        assert.deepEqual(await evaluate('previewAlerts'),[]);
        await evaluate('saveToLocalStorage()');
        await reload();
        await evaluate("document.querySelector('#history-list button').click()");
        assert.equal(await evaluate('lastGeneratedResults[0].questions[0].stem'),'Which conclusion follows?');
        await evaluate(`
            closeResults();
            window.previewAlerts=[];
            window.alert=message=>previewAlerts.push(message);
            state.history=[{id:'broken',subjectName:'Preserved exam',timestamp:123,data:{unexpected:true}}];
            const before=JSON.stringify(state.history);
            window.previewBefore=before;
            renderHistory();document.querySelector('#history-list button').click();
        `);
        assert.match(await evaluate('previewAlerts[0]'),/Could not open this saved exam/);
        assert.equal(await evaluate('JSON.stringify(state.history)===previewBefore'),true);
        await evaluate(`
            closeResults();
            const subject={id:'coverage-preview',name:'History',schoolYearId:state.currentSchoolYearId};
            const competencies=['one','two'].map((id,i)=>({id,title:'Explain '+id,hours:1,
                bank:i?'S2':'S1',term:'T2',notes:'Teaching notes',cognitiveCeiling:'Understanding'}));
            const session=AppSession.createSession(subject,competencies,4,'A','Saved exam','Mock','low',{termKey:'T2',target:'TERM'});
            session.blueprintSlots.forEach(slot=>{
                slot.status='ACCEPTED';
                slot.acceptedQuestion=AppSession.bindQuestionToSlot({
                    stimulus:'A useful context.',stem:'Stored question '+slot.slotId,
                    options:['One','Two','Three','Four'],answer_index:0,
                    cognitive_level:slot.plannedBloomLevel,rationale:'Saved explanation'
                },slot);
            });
            window.validCoverage=AppSession.finalizeAssessmentAssembly(session);
            validCoverage[1].assessmentRoster=validCoverage[1].assessmentRoster.map(entry=>
                Object.fromEntries(Object.entries(entry).reverse()));
            validCoverage[1].assessmentScope=Object.fromEntries(Object.entries(validCoverage[1].assessmentScope).reverse());
            AppLogic.validateAssessmentCoverage(validCoverage);
            state.history=[{id:'sorted-maps',subjectName:'History',data:validCoverage}];
            renderHistory();document.querySelector('#history-list button').click();
        `);
        assert.equal(await evaluate("!!document.getElementById('exam-coverage-warning')"),false);
        await evaluate(`
            closeResults();
            window.conflicted=structuredClone(validCoverage);
            conflicted[0].hours=999;
            state.history=[{id:'conflicted',subjectName:'History',data:conflicted}];
            window.conflictedBefore=JSON.stringify(state.history);
            renderHistory();document.querySelector('#history-list button').click();
        `);
        assert.equal(await evaluate("document.getElementById('results-modal').classList.contains('hidden')"),false);
        assert.match(await evaluate("document.getElementById('exam-coverage-warning').textContent"),/Read-only saved exam/);
        assert.equal(await evaluate("document.querySelectorAll('#results-content [data-field=stem]').length"),4);
        assert.equal(await evaluate("document.getElementById('download-docx-btn').disabled"),true);
        assert.equal(await evaluate("document.getElementById('download-saved-record').disabled"),false);
        await evaluate(`
            var selected=document.querySelector('#results-content [data-field="stem"]');
            var range=document.createRange();range.selectNodeContents(selected);
            window.getSelection().removeAllRanges();window.getSelection().addRange(range);
            document.getElementById('refine-toolbar').classList.remove('hidden');
            document.dispatchEvent(new MouseEvent('mouseup'));
            openRefineDialog();
        `);
        assert.equal(await evaluate("document.getElementById('refine-toolbar').classList.contains('hidden')"),true);
        assert.equal(await evaluate("document.getElementById('refine-modal').classList.contains('hidden')"),true);
        assert.equal(await evaluate('JSON.stringify(state.history)===conflictedBefore'),true);
        assert.equal(await evaluate(`(()=>{
            try{AppLogic.validateAssessmentCoverage(conflicted);return false;}catch{return true;}
        })()`),true);
        await evaluate(`
            window.backupBlob=null;
            URL.createObjectURL=blob=>{backupBlob=blob;return 'blob:test';};
            HTMLAnchorElement.prototype.click=function(){};
            document.getElementById('download-saved-record').click();
        `);
        assert.equal(await evaluate(`(async()=>{
            const saved=JSON.parse(await backupBlob.text());
            return JSON.stringify(saved.data)===JSON.stringify(conflicted);
        })()`),true);
        await evaluate('showResults(validCoverage)');
        assert.equal(await evaluate("document.getElementById('download-docx-btn').disabled"),false);
        assert.equal(await evaluate("!!document.getElementById('exam-coverage-warning')"),false);
        await evaluate(`
            var selected=document.querySelector('#results-content [data-field="stem"]');
            var range=document.createRange();range.selectNodeContents(selected);
            window.getSelection().removeAllRanges();window.getSelection().addRange(range);
            document.dispatchEvent(new MouseEvent('mouseup'));
        `);
        assert.equal(await evaluate("document.getElementById('refine-toolbar').classList.contains('hidden')"),false);
        await evaluate("closeResults(); showResults(validCoverage)");
        assert.equal(await evaluate("document.getElementById('refine-toolbar').classList.contains('hidden')"),true);
        assert.deepEqual(pageErrors,[]);
        console.log('PASS: unordered metadata maps validate; conflicted records open read-only with exact backup, strict validation remains active, and valid exams restore export controls.');
        console.log('PASS: nested synced exam opens through the actual history button, retains all content after reload, tolerates missing timestamps and reports invalid previews without discarding data.');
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
