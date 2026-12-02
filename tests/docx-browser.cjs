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
        assert.equal(await evaluate('APP_VERSION'), 'v1.6.0');
        assert.deepEqual(pageErrors, []);

        const fixturePath = process.env.TESTMAKER_DOCX_FIXTURE;
        const supplied = fixturePath ? JSON.parse(fs.readFileSync(fixturePath, 'utf8')) : null;
        const generated = await evaluate(`(() => {
            const subject = { id: 'word-six', name: 'Pag-aaral ng Kasaysayan at Lipunang Pilipino',
                schoolYearId: 'sy-2026-2027', competencies: [
                    ['Explain struggle', 7, 'S1', 'Understanding'],
                    ['Analyze resistance', 7, 'S1', 'Analyzing'],
                    ['Evaluate movements', 8, 'S2', 'Evaluating'],
                    ['Analyze adaptation', 6, 'S2', 'Analyzing'],
                    ['Evaluate adaptation', 7, 'ADDITIONAL', 'Evaluating'],
                    ['Relate experiences', 7, 'ADDITIONAL', 'Understanding']
                ].map(([title, hours, bank, cognitiveCeiling], i) =>
                    ({id: 'word-c' + i, title, hours, bank, cognitiveCeiling, term: 'T2', notes: 'Taught content'})) };
            const workflow = PromptWorkflow.create(subject, subject.competencies, 60, 'A',
                'Term Examination', {termKey: 'T2', target: 'TERM'});
            workflow.session.blueprintSlots.forEach((slot, i) => {
                slot.status = 'ACCEPTED';
                slot.acceptedQuestion = AppSession.bindQuestionToSlot({
                    stimulus: 'Pinag-aralan ng komunidad ang kanilang magkakatulad na karanasan.',
                    stem: 'Aling pahayag ang naaayon sa ipinakitang pagkilos? Item ' + (i + 1),
                    options: i % 4 === 0 ? ['Pakikibaka', 'Pakikiangkop', 'Kamalayan', 'Pagkakaisa'] : [
                        'Nagpapakita ito ng personal na pagdepende sa mga lokal na pinuno.',
                        'Iniuugnay nito ang personal na karanasan sa mas malawak na suliranin ng komunidad.',
                        'Ipinahihiwatig nito na sapat ang pagkilos nang nag-iisa sa bawat pagkakataon.',
                        'Inihihiwalay nito ang karanasan ng bawat pamilya sa kalagayan ng buong bayan.'
                    ], answer_index: 1, cognitive_level: slot.plannedBloomLevel,
                    rationale: 'SECRET_ANSWER_RATIONALE'
                }, slot);
            });
            return AppSession.finalizeAssessmentAssembly(workflow.session);
        })()`);
        const results = supplied?.data || generated;
        assert.equal(results.length, 6);
        const count = results.reduce((sum, group) => sum + group.questions.length, 0);
        assert.equal(count, 60);
        await evaluate(`
            window.wordResults = ${JSON.stringify(results)};
            window.wordDownloads = [];
            window.wordBlobs = new Map();
            const makeUrl = URL.createObjectURL.bind(URL);
            URL.createObjectURL = blob => {
                const url = makeUrl(blob); wordBlobs.set(url, blob); return url;
            };
            HTMLAnchorElement.prototype.click = function() { wordDownloads.push({url:this.href,name:this.download}); };
            const localFetch = fetch.bind(window);
            window.fetch = (...args) => {
                if (!String(args[0]).startsWith('assets/templates/')) throw new Error('Unexpected non-template request');
                return localFetch(...args);
            };
            localStorage.removeItem(ExamDocxUI.storageKey);
            showResults(wordResults);
            addToHistory(wordResults, 'A', wordResults[0].subjectName);
        `);
        for (let i = 0; i < 100 && !await evaluate('wordDownloads.length'); i++) await delay(100);
        assert.equal(await evaluate('wordDownloads.length'), 1, 'Final save automatically exports one DOCX');
        assert.ok(await evaluate("wordDownloads[0].name.endsWith('.docx')"));
        assert.ok(await evaluate("wordDownloads[0].name.includes('2026-2027')"));
        assert.equal(await evaluate('state.history[0].data[0].documentProfile.preparedBy'), 'Jhunrie G. Bayog');
        const binary = await evaluate(`(async () => {
            const bytes = new Uint8Array(await wordBlobs.get(wordDownloads[0].url).arrayBuffer());
            return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        })()`);
        const output = path.join(root, '.artifacts', 'docx-template', 'TestMaker-School-Exam.docx');
        fs.mkdirSync(path.dirname(output), {recursive:true});
        fs.writeFileSync(output, Buffer.from(binary, 'base64'));
        console.log('PASS: real finalized six-competency, 60-item assessment auto-downloads a genuine student DOCX.');
        const inspection = await evaluate(`(async () => {
            const template = await ExamDocx.templatePromise;
            const profile = wordResults[0].documentProfile;
            const parts = ExamDocx.buildParts(wordResults, profile, template);
            const xml = ExamDocx.parse(new TextDecoder().decode(parts.get('word/document.xml')));
            const paragraphs = Array.from(ExamDocx.elements(xml, 'body')[0].children).filter(p => p.localName === 'p');
            const numbered = paragraphs.filter(p => ExamDocx.elements(p,'numPr').length);
            const expected = ExamDocx.questions(wordResults);
            if (numbered.length !== 60) throw new Error('Expected 60 numbered questions; got ' + numbered.length);
            expected.forEach((q, index) => {
                if (numbered[index].textContent !== q.text) throw new Error('Question order/text changed at ' + (index+1));
                const between = [];
                let p = numbered[index].nextElementSibling;
                while (p && p !== numbered[index+1] && !p.textContent.startsWith('PREPARED BY:')) {
                    if (p.textContent) between.push(p.textContent);
                    p = p.nextElementSibling;
                }
                q.options.forEach((option, i) => {
                    if (between[i] !== 'ABCD'[i] + '. ' + option) throw new Error('Option changed at ' + (index+1));
                });
            });
            const altered = structuredClone(wordResults);
            altered[0].questions[0].stimulus = 'Tubig < 4 & lupa > 2.';
            altered[0].questions[0].stem = 'Aling pahayag ang angkop?\\nGamitin ang datos.';
            altered[0].questions[0].options[0] = 'Isang "sipi" & <halimbawa> {{NOT_TEMPLATE}}';
            const escaped = ExamDocx.buildParts(altered, profile, template);
            const parsed = ExamDocx.parse(new TextDecoder().decode(escaped.get('word/document.xml')));
            if (!parsed.documentElement.textContent.includes('Tubig < 4 & lupa > 2.')) throw new Error('XML escaping lost text');
            const firstQuestion = ExamDocx.elements(parsed, 'p').find(p => ExamDocx.elements(p, 'numPr').length);
            if (ExamDocx.elements(firstQuestion, 'br').length !== 1) throw new Error('Question line break lost');
            if (!parsed.documentElement.textContent.includes('{{NOT_TEMPLATE}}')) throw new Error('Question content was treated as a template field');
            const large = [{totalRequested:100, questions:Array.from({length:100}, (_,i) => ({
                question:'Longer exam item ' + (i+1), options:['One','Two','Three','Four']
            }))}];
            const largeParts = ExamDocx.buildParts(large, profile, template);
            const largeXml = ExamDocx.parse(new TextDecoder().decode(largeParts.get('word/document.xml')));
            if (ExamDocx.elements(largeXml,'numPr').length !== 100) throw new Error('Template capacity truncated the exam');
            const invalid = structuredClone(wordResults);
            invalid[0].questions[0].options.pop();
            let invalidRejected = false;
            try { ExamDocx.buildParts(invalid, profile, template); } catch { invalidRejected = true; }
            const draft = structuredClone(wordResults);
            draft[0].assessmentStatus = 'TeacherReviewRequired';
            let draftRejected = false;
            try { ExamDocx.buildParts(draft, profile, template); } catch { draftRejected = true; }
            let missingRejected = false;
            try { ExamDocx.buildParts(wordResults.slice(0,5), profile, template); } catch { missingRejected = true; }
            return {count:numbered.length, invalidRejected,draftRejected,missingRejected,
                noSecret:!xml.documentElement.textContent.includes('SECRET_ANSWER_RATIONALE'),
                noTokens:!xml.documentElement.textContent.includes('{{'),
                header:ExamDocx.parse(new TextDecoder().decode(parts.get('word/header2.xml'))).documentElement.textContent};
        })()`);
        assert.equal(inspection.count, 60);
        for (const flag of ['invalidRejected','draftRejected','missingRejected','noSecret','noTokens']) assert.equal(inspection[flag], true, flag);
        assert.ok(inspection.header.includes('2026-2027'));
        assert.ok(!inspection.header.includes('2025-2026'));
        console.log('PASS: every question and choice stays in source order; answers stay private; XML, newlines and incomplete exam guards work.');

        // Verify the actual ZIP, including every preserved original package byte.
        const template = JSON.parse(fs.readFileSync(path.join(root,'assets/templates/shs-exam.json'),'utf8'));
        const bytes = Buffer.from(binary, 'base64');
        const parts = new Map();
        let offset = 0;
        while (bytes.readUInt32LE(offset) === 0x04034b50) {
            const length = bytes.readUInt32LE(offset+18);
            const nameLength = bytes.readUInt16LE(offset+26);
            const extraLength = bytes.readUInt16LE(offset+28);
            const name = bytes.subarray(offset+30,offset+30+nameLength).toString('utf8');
            const start = offset+30+nameLength+extraLength;
            parts.set(name, bytes.subarray(start,start+length));
            offset = start+length;
        }
        assert.equal(parts.size, 23);
        const editable = new Set(['word/document.xml','word/header2.xml','word/settings.xml','word/footer1.xml']);
        for (const [name, part] of Object.entries(template.parts)) {
            if (!editable.has(name)) assert.deepEqual(parts.get(name), Buffer.from(part.data,part.encoding === 'base64' ? 'base64' : 'utf8'), name);
        }
        assert.equal(bytes.readUInt32LE(bytes.length-22), 0x06054b50);
        console.log('PASS: logos, source styles, numbering, fonts, theme and relationships survive byte-for-byte in the downloaded package.');

        await evaluate(`
            document.getElementById('word-details-btn').click();
            document.getElementById('docx-field-preparedBy').value = 'Teacher QA';
            document.getElementById('docx-field-heading').value = 'CUSTOM TERM EXAM';
            document.getElementById('docx-auto-export').checked = false;
            document.getElementById('docx-save-details').click();
        `);
        assert.equal(await evaluate('state.history[0].data[0].documentProfile.preparedBy'), 'Teacher QA');
        assert.equal(await evaluate('state.history[0].data[0].documentProfile.heading'), 'CUSTOM TERM EXAM');
        await evaluate("ExamDocxUI.close(); document.getElementById('download-docx-btn').click()");
        for (let i = 0; i < 100 && await evaluate('wordDownloads.length') < 2; i++) await delay(100);
        assert.equal(await evaluate('wordDownloads.length'), 2, 'Existing exams can be re-exported without generation');
        await reload();
        assert.equal(await evaluate('state.history[0].data[0].documentProfile.preparedBy'), 'Teacher QA');
        assert.equal(await evaluate('ExamDocxUI.preferences().autoExport'), false);
        assert.deepEqual(pageErrors, []);
        console.log('PASS: editable Word details persist with saved exams across reload; existing exam download and auto-export opt-out work.');
        console.log('WORD_QA_SAMPLE=' + output);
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
