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
        assert.equal(await evaluate('APP_VERSION'), 'v1.6.4');
        assert.deepEqual(pageErrors, []);


        const fixture=process.env.TESTMAKER_TOS_FIXTURE
            ? JSON.parse(fs.readFileSync(process.env.TESTMAKER_TOS_FIXTURE,'utf8'))
            : {data:[7,7,8,6,7,7].map((hours,i)=>({
                competency:'Learning competency '+(i+1),hours,subjectName:'History',
                schoolYearId:'sy-2026-2027',totalRequested:60,
                questions:Array.from({length:[10,10,11,9,10,10][i]},(_,j)=>({
                    question:'Question '+i+'-'+j,options:['One','Two','Three','Four'],cognitive_level:'Remembering'
                }))
            }))};
        await evaluate('window.tosResults='+JSON.stringify(fixture.data));
        const report=await evaluate(`(async()=>{
            const template=await (await fetch('assets/templates/school-tos.json')).json();
            window.tosParts=TOSXlsx.buildParts(tosResults,template);
            for(const name of ['xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml']){
                const xml=ExamDocx.parse(new TextDecoder().decode(tosParts.get(name)));
                const cell=ref=>TOSXlsx.elements(xml,'c').find(c=>c.getAttribute('r')===ref);
                if(cell('B17').textContent!=='SUM(B9:B16)42')throw new Error('Hours total wrong');
                if(cell('K17').textContent!=='SUM(K9:K16)60')throw new Error('Items total wrong');
                tosResults.forEach((r,i)=>{
                    if(cell('A'+(9+i)).textContent!==r.competency)throw new Error('Competency omitted or reordered');
                });
                if(TOSXlsx.elements(xml,'mergeCell').length!==15)throw new Error('Merges lost');
            }
            const many=Array.from({length:12},(_,i)=>({
                competency:'Competency '+i,hours:1,questions:[{question:'Item '+i,
                    options:['A','B','C','D'],cognitive_level:'Remembering'}]
            }));
            const expanded=TOSXlsx.buildParts(many,template);
            const xml=ExamDocx.parse(new TextDecoder().decode(expanded.get('xl/worksheets/sheet1.xml')));
            if(!TOSXlsx.elements(xml,'c').some(c=>c.getAttribute('r')==='A20'&&c.textContent==='Competency 11'))
                throw new Error('Additional competencies truncated');
            if(!TOSXlsx.elements(xml,'c').some(c=>c.getAttribute('r')==='B21'&&c.textContent==='SUM(B9:B20)12'))
                throw new Error('Expanded formulas wrong');
            let rejected=false;
            try{TOSXlsx.buildParts(tosResults.slice(0,5),template);}catch{rejected=true;}
            if(!rejected)throw new Error('Missing competency not rejected');
            const bytes=new Uint8Array(await ExamDocx.zip(tosParts).arrayBuffer());
            return {binary:btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''))};
        })()`);
        const output=path.join(root,'.artifacts/docx-template/TestMaker-School-TOS.xlsx');
        fs.writeFileSync(output,Buffer.from(report.binary,'base64'));
        assert.deepEqual(pageErrors,[]);
        console.log('PASS: both template sheets retain six competencies, 42 hours, 60 items, merged headers and correct formulas; 12-competency expansion and missing-competency rejection pass.');
        console.log('TOS_QA_SAMPLE='+output);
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
