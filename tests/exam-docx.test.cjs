const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function engine() {
    const storage = new Map();
    const context = vm.createContext({
        console, Blob, TextEncoder, Uint8Array, DataView, atob,
        document: { addEventListener() {} },
        state: { schoolYears: [{id:'sy-2026-2027',name:'SY 2026-2027'}] },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key)
        }
    });
    context.window = context;
    for (const name of ['app-logic.js','app-session.js','prompt-workflow.js','exam-docx.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets',name),'utf8'),context);
    }
    return code => vm.runInContext(code,context);
}

test('Word details use the saved exam subject, term and year instead of the active selection', () => {
    const run = engine();
    const actual = JSON.parse(run(`JSON.stringify(ExamDocx.profile({
        subjectName:'History', schoolYearId:'sy-2025-2026',
        examTitle:'Term exam', assessmentScope:{termKey:'T2',target:'TERM'}
    }, state.schoolYears))`));
    assert.equal(actual.subject, 'HISTORY');
    assert.equal(actual.schoolYear, '2025-2026');
    assert.equal(actual.heading, 'IKALAWANG TERMINONG PAGSUSULIT SA');
    assert.equal(actual.grade,'GRADE 11');
});

test('saved per-exam Word details override later defaults and valid missing-year details stay explicit', () => {
    const run = engine();
    assert.equal(run(`ExamDocx.profile({documentProfile:{preparedBy:'Original teacher'}},[],{preparedBy:'New teacher'}).preparedBy`), 'Original teacher');
    assert.equal(run(`ExamDocx.profile({subjectName:'Imported subject'},state.schoolYears).schoolYear`), '');
    assert.equal(run(`ExamDocx.profile({assessmentScope:{target:'S2'}}).heading`), 'IKALAWANG LAGUMANG PAGSUSULIT SA');
});

test('student questions preserve legacy and structured text, all choices and the saved ordering', () => {
    const run = engine();
    const questions = JSON.parse(run(`JSON.stringify(ExamDocx.questions([{
        totalRequested:2, questions:[
            {stimulus:'May datos.',stem:'Alin ang tama?',options:['A','B','C','D'],rationale:'SECRET'},
            {question:'Lumang tanong?',options:['Isa','Dalawa','Tatlo','Apat']}
        ]
    }]))`));
    assert.deepEqual(questions, [
        {text:'May datos. Alin ang tama?',options:['A','B','C','D']},
        {text:'Lumang tanong?',options:['Isa','Dalawa','Tatlo','Apat']}
    ]);
    assert.ok(!JSON.stringify(questions).includes('SECRET'));
    assert.equal(run(`ExamDocx.questions([{questions:[{
        stimulus:'May datos.',stem:'May datos. Alin ang tama?',options:['A','B','C','D']
    }]}])[0].text`),'May datos. Alin ang tama?');
});

test('partial exams, teacher drafts, placeholders and incomplete choices cannot become student DOCX files', () => {
    const run = engine();
    const question = "{question:'Tanong?',options:['A','B','C','D']}";
    assert.throws(() => run(`ExamDocx.questions([{totalRequested:2,questions:[${question}]}])`),/incomplete/);
    assert.throws(() => run(`ExamDocx.questions([{assessmentStatus:'TeacherReviewRequired',questions:[${question}]}])`),/finalizing/);
    assert.throws(() => run(`ExamDocx.questions([{questions:[{question:'[SLOT UNRESOLVED - TEACHER REVIEW REQUIRED]',options:['A','B','C','D']}]}])`),/incomplete/);
    assert.throws(() => run(`ExamDocx.questions([{questions:[{question:'Tanong?',options:['A','B','C']}]}])`),/incomplete/);
});

test('both prompt and API sessions snapshot Word details and retain them in their result metadata', () => {
    const run = engine();
    run(`
        globalThis.subject = {id:'s',name:'History',schoolYearId:'sy-2026-2027'};
        globalThis.comps = [{id:'c',title:'Explain history',cognitiveCeiling:'Understanding',hours:1,bank:'S1',term:'T2'}];
        globalThis.manual = PromptWorkflow.create(subject,comps,4,'A','Exam',{termKey:'T2',target:'TERM'});
        globalThis.api = AppSession.createSession(subject,comps,4,'A','Exam','Mock','low',{termKey:'T2',target:'TERM'});
        localStorage.setItem(ExamDocxUI.storageKey,JSON.stringify({defaults:{grade:'GRADE 12',preparedBy:'Changed'}}));
    `);
    assert.equal(run('manual.session.documentProfile.grade'),'GRADE 11');
    assert.equal(run('api.documentProfile.preparedBy'),'Jhunrie G. Bayog');
    assert.equal(run('AppSession.getResultMetadata(manual.session,0).documentProfile.grade'),'GRADE 11');
    assert.equal(run('ExamDocxUI.profileForMetadata(subject).grade'),'GRADE 12');
});

test('ZIP creation has correct CRC32, Unicode names, package lengths and directory records', async () => {
    const run = engine();
    assert.equal(run("ExamDocx.crc32(new TextEncoder().encode('123456789'))"),0xcbf43926);
    const blob = run("ExamDocx.zip(new Map([['word/páge.xml', new TextEncoder().encode('<w:p>ñ</w:p>')]]))");
    const bytes = Buffer.from(await blob.arrayBuffer());
    assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(bytes.readUInt32LE(0),0x04034b50);
    assert.equal(bytes.readUInt16LE(6),0x0800);
    const nameLength = bytes.readUInt16LE(26);
    assert.equal(bytes.subarray(30,30+nameLength).toString(),'word/páge.xml');
    const central = 30+nameLength+bytes.readUInt32LE(18);
    assert.equal(bytes.readUInt32LE(central),0x02014b50);
    assert.equal(bytes.readUInt32LE(central+16),bytes.readUInt32LE(14));
    assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);
    assert.equal(bytes.readUInt32LE(bytes.length-6),central);
});

test('compact choices are conservative and download names remain valid on Windows', () => {
    const run = engine();
    assert.equal(run("ExamDocx.compact(['Isa','Dalawa','Tatlo','Apat'])"),true);
    assert.equal(run("ExamDocx.compact(['Line\\nbreak','B','C','D'])"),false);
    assert.equal(run("ExamDocx.compact(['An option far too long for the narrow source column','B','C','D'])"),false);
    const filename = run("ExamDocx.filename({subject:'Kasaysayan: Pagsusulit?',heading:'Term/2',schoolYear:'2026-2027'})");
    assert.ok(filename.endsWith('.docx'));
    assert.ok(!/[<>:"/\\|?*]/.test(filename));
});

test('the distributed template contains school assets and editable placeholders without the old exam', () => {
    const template = JSON.parse(fs.readFileSync(path.join(__dirname,'../assets/templates/shs-exam.json'),'utf8'));
    assert.equal(template.format,'testmaker-word-template-v1');
    assert.equal(Object.keys(template.parts).length,23);
    assert.ok(template.parts['word/media/image1.png']);
    assert.ok(template.parts['word/media/image2.png']);
    assert.ok(template.parts['word/document.xml'].data.includes('{{QUESTION}}'));
    assert.ok(!template.parts['word/document.xml'].data.includes('Ang pakikibaka ay isang mahalagang konsepto'));
    assert.ok(template.parts['word/header2.xml'].data.includes('SY: {{SCHOOL_YEAR}}'));
    assert.ok(!template.parts['docProps/core.xml'].data.includes('lastModifiedBy'));
});
