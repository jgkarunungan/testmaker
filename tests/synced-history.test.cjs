const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
function harness(){
    const context=vm.createContext({console,window:{}});
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/app-logic.js'),'utf8'),context);
    // Exercise the real sync sanitizer without opening an account or contacting Firebase.
    const sync=fs.readFileSync(path.join(__dirname,'../assets/firebase-sync.js'),'utf8')
        .replace('    window.FirebaseSync = {','    window.cleanSyncedHistory = cleanHistoryItem;\n    window.FirebaseSync = {');
    vm.runInContext(sync,context);
    return expression=>vm.runInContext(expression,context);
}
test('cloud history unwraps full assessment envelopes while preserving IDs, questions and metadata',()=>{
    const run=harness();
    const output=JSON.parse(run(`JSON.stringify(window.cleanSyncedHistory({
        id:'old-id',timestamp:'Today',subjectName:'History',category:'B',updatedAt:{seconds:123},
        data:{exportType:'full_assessment',data:[{competency:'First',hours:7,
            documentProfile:{grade:'GRADE 11'},questions:[{question:'Original',answer_index:2}]}]}
    }))`));
    assert.equal(output.id,'old-id');
    assert.equal(output.category,'B');
    assert.equal(output.data.length,1);
    assert.equal(output.data[0].questions[0].answer_index,2);
    assert.equal(output.data[0].documentProfile.grade,'GRADE 11');
    assert.equal(output.updatedAt,undefined);
});
test('nested and serialized historical payloads normalize without changing the stored source',()=>{
    const run=harness();
    run(`globalThis.item={id:'a',data:{data:JSON.stringify([{competency:'Saved',questions:[]}])}};`);
    assert.equal(run('AppLogic.normalizeHistoryRecord(item).data[0].competency'),'Saved');
    assert.equal(run('Array.isArray(item.data)'),false);
    assert.equal(run('typeof item.data.data'),'string');
});
test('canonical records retain their identity; malformed payloads are preserved for visible errors',()=>{
    const run=harness();
    run("globalThis.item={id:'a',data:[{competency:'First',questions:[]}]};");
    assert.equal(run('AppLogic.normalizeHistoryRecord(item) === item'),true);
    assert.equal(run("AppLogic.getAssessmentResults('invalid JSON')"),'invalid JSON');
    assert.equal(run('AppLogic.normalizeHistoryRecord(null)'),null);
});
