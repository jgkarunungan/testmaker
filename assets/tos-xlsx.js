/** Populate the original school TOS package, retaining styles and native print settings. */
const TOSXlsx = {
    ns:'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    levels:['Remembering','Understanding','Applying','Analyzing','Evaluating','Creating'],
    elements(xml,name){return Array.from(xml.getElementsByTagNameNS(this.ns,name));},
    rows(results){
        ExamDocx.questions(results);
        const total=results.reduce((n,r)=>n+Number(r.hours||0),0);
        if(!(total>0))throw new Error('TOS requires teaching hours.');
        let number=0;
        return results.map(r=>{
            const hours=Number(r.hours),positions=this.levels.map(()=>[]);
            if(!Number.isFinite(hours)||hours<=0)throw new Error('Invalid teaching hours for '+r.competency);
            for(const q of AppLogic.getQuestions(r)){
                const i=this.levels.indexOf(q.cognitive_level);
                if(i<0)throw new Error('Unknown cognitive level at question '+(number+1));
                positions[i].push(++number);
            }
            return {title:r.competency,hours,weight:hours/total,planned:r.plannedItems??AppLogic.getQuestions(r).length,
                actual:AppLogic.getQuestions(r).length,positions};
        });
    },
    ranges(values){
        const out=[];
        for(let i=0;i<values.length;i++){
            const start=values[i];let end=start;
            while(values[i+1]===end+1)end=values[++i];
            out.push(start===end?String(start):start+'–'+end);
        }
        return out.join(', ');
    },
    cell(xml,row,col,value,formula=null){
        const ref=col+row.getAttribute('r');
        let c=Array.from(row.children).find(c=>c.getAttribute('r')===ref);
        if(!c){c=xml.createElementNS(this.ns,'c');c.setAttribute('r',ref);row.appendChild(c);}
        c.replaceChildren();c.removeAttribute('t');
        if(typeof value==='number'){
            if(formula){const f=xml.createElementNS(this.ns,'f');f.textContent=formula;c.appendChild(f);}
            const v=xml.createElementNS(this.ns,'v');v.textContent=String(value);c.appendChild(v);
        }else{
            c.setAttribute('t','inlineStr');
            const is=xml.createElementNS(this.ns,'is'),t=xml.createElementNS(this.ns,'t');
            t.textContent=String(value??'');is.appendChild(t);c.appendChild(is);
        }
    },
    buildParts(results,template){
        if(template.format!=='testmaker-tos-template-v1')throw new Error('Invalid TOS template.');
        const rows=this.rows(results),profile=ExamDocxUI.profileForMetadata(results[0]);
        const parts=new Map(Object.entries(template.parts).map(([name,p])=>[name,p.encoding==='base64'
            ?Uint8Array.from(atob(p.data),c=>c.charCodeAt(0)):new TextEncoder().encode(p.data)]));
        const extra=Math.max(0,rows.length-8),total=17+extra;
        const encode=(name,xml)=>parts.set(name,new TextEncoder().encode(ExamDocx.serialize(xml)));
        for(const name of ['xl/worksheets/sheet1.xml','xl/worksheets/sheet2.xml']){
            const xml=ExamDocx.parse(template.parts[name].data),data=this.elements(xml,'sheetData')[0];
            const original=this.elements(xml,'row'),prototype=original.find(r=>r.getAttribute('r')==='9').cloneNode(true);
            for(const row of original){
                const index=Number(row.getAttribute('r'));
                if(index>=9&&index<=16){row.remove();continue;}
                if(index>=17){
                    row.setAttribute('r',index+extra);
                    for(const c of row.children)c.setAttribute('r',c.getAttribute('r').replace(/\d+$/,index+extra));
                }
            }
            const totalRow=Array.from(data.children).find(r=>Number(r.getAttribute('r'))===total);
            for(let i=0;i<Math.max(8,rows.length);i++){
                const row=prototype.cloneNode(true),index=9+i;row.setAttribute('r',index);
                for(const c of row.children)c.setAttribute('r',c.getAttribute('r').replace(/\d+$/,index));
                const item=rows[i];
                if(item){
                    Array.from(row.children).forEach((c,i)=>c.setAttribute('s',[5,6,7,6,8,8,9,9,10,10,6][i]));
                    const values=[item.title,item.hours,item.weight,item.planned,...item.positions.map(p=>this.ranges(p)),item.actual];
                    values.forEach((v,c)=>this.cell(xml,row,'ABCDEFGHIJK'[c],v,c===2?'B'+index+'/$B$'+total:null));
                    const lines=Math.max(Math.ceil(item.title.length/47),...values.slice(4,10).map(v=>Math.ceil(v.length/13)),2);
                    row.setAttribute('ht',Math.max(36,lines*15+8));row.setAttribute('customHeight','1');
                }else {row.setAttribute('ht','20.1');Array.from(row.children).forEach(c=>c.setAttribute('s','11'));}
                data.insertBefore(row,totalRow);
            }
            this.cell(xml,totalRow,'A','TOTAL');
            for(const [col,value] of [['B',rows.reduce((n,r)=>n+r.hours,0)],['C',1],
                ['D',rows.reduce((n,r)=>n+r.planned,0)],['K',rows.reduce((n,r)=>n+r.actual,0)]])
                this.cell(xml,totalRow,col,value,'SUM('+col+'9:'+col+(total-1)+')');
            this.elements(xml,'c').find(c=>c.getAttribute('r')==='C'+total).setAttribute('s','7');
            for(let l=0;l<6;l++)this.cell(xml,totalRow,'EFGHIJ'[l],rows.reduce((n,r)=>n+r.positions[l].length,0));
            const set=(ref,value)=>this.cell(xml,this.elements(xml,'row').find(r=>r.getAttribute('r')===ref.match(/\d+/)[0]),ref.match(/[A-Z]+/)[0],value);
            set('A1',profile.school);set('A3',profile.subject);
            set('A4',(results[0].examTitle||profile.heading)+' | SY '+profile.schoolYear+' | Set '+(results[0].category||'A'));
            set('B6','Time Spent\n(hours)');
            set('D6','Items per\nCompetency');set('E8','REMEMBER');
            for(const number of ['6','7','8']){
                const row=this.elements(xml,'row').find(r=>r.getAttribute('r')===number);
                row.setAttribute('ht','22');row.setAttribute('customHeight','1');
            }
            // These paired columns are Bloom groupings, not guaranteed difficulty ratings.
            set('E7','Remember / Understand');set('G7','Apply / Analyze');set('I7','Evaluate / Create');
            for(const m of this.elements(xml,'mergeCell'))m.setAttribute('ref',m.getAttribute('ref').replace(/([A-Z]+)(\d+)/g,(_,c,r)=>c+(Number(r)>=17?Number(r)+extra:r)));
            this.elements(xml,'dimension')[0].setAttribute('ref','A1:K'+(24+extra));
            const setup=this.elements(xml,'pageSetup')[0];setup.setAttribute('fitToWidth','1');setup.setAttribute('fitToHeight','0');
            this.elements(xml,'selection').forEach(n=>{n.setAttribute('activeCell','A1');n.setAttribute('sqref','A1');});
            encode(name,xml);
        }
        for(const name of ['xl/drawings/drawing1.xml','xl/drawings/drawing2.xml']){
            const xml=ExamDocx.parse(template.parts[name].data);
            Array.from(xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing','row'))
                .forEach(n=>n.textContent=Number(n.textContent)+extra);
            Array.from(xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main','t'))
                .filter(n=>n.textContent.includes('MR. JHUNRIE G. BAYOG')).forEach(n=>n.textContent=profile.preparedBy||'');
            encode(name,xml);
        }
        const wb=ExamDocx.parse(template.parts['xl/workbook.xml'].data);
        const calc=this.elements(wb,'calcPr')[0];calc.setAttribute('fullCalcOnLoad','1');calc.setAttribute('forceFullCalc','1');
        this.elements(wb,'workbookView').forEach(n=>n.setAttribute('activeTab','0'));
        encode('xl/workbook.xml',wb);
        return parts;
    },
    async download(results){
        try{
            ExamDocxUI.status('Preparing Excel TOS…');
            const snapshot=structuredClone(results);
            if(!this.template)this.template=await fetch('assets/templates/school-tos.json?v=1.6.1').then(r=>{
                if(!r.ok)throw new Error('Could not load the school TOS template.');return r.json();
            });
            const zip=ExamDocx.zip(this.buildParts(snapshot,this.template));
            const blob=new Blob([zip],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
            const url=URL.createObjectURL(blob),a=document.createElement('a');
            a.href=url;a.download='TOS_'+(snapshot[0].subjectName||'Assessment').replace(/[^\p{L}\p{N}-]+/gu,'_')+'.xlsx';
            document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
            ExamDocxUI.status('Excel TOS prepared using your school template.');
        }catch(error){ExamDocxUI.status('TOS export stopped: '+error.message);}
    }
};
