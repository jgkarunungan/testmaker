/**
 * Student DOCX export from the retained school's Word components.
 * The template is a local, sanitized package manifest. Only content slots,
 * field-update settings and document properties change. No AI or CDN is used.
 */
const ExamDocx = {
    templateUrl: 'assets/templates/shs-exam.json?v=1.6.0',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    defaults: {
        division: 'SCHOOLS DIVISION OF ALBAY', school: 'SAN ANTONIO NATIONAL HIGH SCHOOL',
        grade: 'GRADE 11', preparedBy: 'Jhunrie G. Bayog', examType: 'Multiple Choice',
        instructions: 'PANUTO: Basahin ang tanong sa bawat bilang at piliin ang letra ng tamang sagot.'
    },

    profile(metadata = {}, schoolYears = [], saved = {}) {
        const scope = metadata.assessmentScope || {};
        const term = { T1: 'UNANG', T2: 'IKALAWANG', T3: 'IKATLONG', T4: 'IKAAPAT NA' }[scope.termKey];
        const quarterly = metadata.curriculumModel === 'semester-quarterly'
            ? { Q1: 'FIRST SEMESTER MIDTERM', Q2: 'FIRST SEMESTER FINAL',
                Q3: 'SECOND SEMESTER MIDTERM', Q4: 'SECOND SEMESTER FINAL' }[scope.termKey] : null;
        const heading = scope.target === 'TERM' && quarterly ? quarterly + ' EXAMINATION IN'
            : scope.target === 'TERM' && term ? term + ' TERMINONG PAGSUSULIT SA'
            : ['S1', 'S2'].includes(scope.target)
                ? (scope.target === 'S1' ? 'UNANG' : 'IKALAWANG') + ' LAGUMANG PAGSUSULIT SA'
                : (metadata.examTitle || 'PAGSUSULIT').toUpperCase();
        // Use the exam's school year, never another currently selected subject's year.
        const year = schoolYears.find(entry => entry.id === metadata.schoolYearId)?.name
            || metadata.schoolYearId?.replace(/^sy[-_]/i, '') || '';
        return { ...this.defaults, ...saved, ...(metadata.gradeLevel ? { grade: metadata.gradeLevel.toUpperCase() } : {}), heading, subject: (metadata.subjectName || '').toUpperCase(),
            schoolYear: year.replace(/^SY[:\s-]*/i, '').trim(), ...metadata.documentProfile };
    },

    clean(value) {
        return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').trim();
    },

    questions(results) {
        if (!Array.isArray(results) || !results.length) throw new Error('Open a generated exam first.');
        AppLogic.validateAssessmentCoverage(results);
        const questions = results.flatMap(result => AppLogic.getQuestions(result));
        if (!questions.length) throw new Error('This exam has no questions to export.');
        if (results.some(result => result.assessmentStatus &&
            result.assessmentStatus !== 'Complete')) {
            throw new Error('Finish reviewing and finalizing this exam before exporting its student DOCX.');
        }
        const planned = results[0].totalRequested;
        if (planned != null && Number(planned) !== questions.length) {
            throw new Error('The exam is incomplete. DOCX export requires every planned question.');
        }
        return questions.map((question, index) => {
            const stem = this.clean(AppLogic.getItemStem(question));
            const stimulus = this.clean(AppLogic.getItemStimulus(question));
            if (!stem || /SLOT UNRESOLVED|TEACHER REVIEW REQUIRED/.test(stem) ||
                !Array.isArray(question.options) || question.options.length !== 4 ||
                question.options.some(option => typeof option !== 'string' || !this.clean(option))) {
                throw new Error('Question ' + (index + 1) + ' is incomplete. Complete it before exporting.');
            }
            // Some legacy questions already include their stimulus in the stem.
            const text = stimulus && !stem.startsWith(stimulus) ? stimulus + ' ' + stem : stem;
            return { text, options: question.options.map(option => this.clean(option)) };
        });
    },

    parse(text) {
        const xml = new DOMParser().parseFromString(text, 'application/xml');
        if (xml.getElementsByTagName('parsererror').length) throw new Error('The Word template contains invalid XML.');
        return xml;
    },

    serialize(xml) { return new XMLSerializer().serializeToString(xml); },
    elements(node, name) { return Array.from(node.getElementsByTagNameNS(this.w, name)); },

    replaceTokens(xml, values) {
        this.elements(xml, 't').forEach(node => {
            node.textContent = node.textContent.replace(/\{\{([A-Z_]+)}}/g, (token, key) => {
                if (!Object.hasOwn(values, key)) throw new Error('Unknown template field: ' + key);
                return this.clean(values[key]);
            });
        });
    },

    property(paragraph, name, attrs = {}) {
        const xml = paragraph.ownerDocument;
        let properties = Array.from(paragraph.children).find(node => node.localName === 'pPr');
        if (!properties) {
            properties = xml.createElementNS(this.w, 'w:pPr');
            paragraph.insertBefore(properties, paragraph.firstChild);
        }
        let property = Array.from(properties.children).find(node => node.localName === name);
        if (!property) {
            property = xml.createElementNS(this.w, 'w:' + name);
            const order = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl',
                'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens',
                'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc',
                'textDirection', 'textAlignment', 'outlineLvl', 'rPr', 'sectPr', 'pPrChange'];
            const next = Array.from(properties.children).find(node => order.indexOf(node.localName) > order.indexOf(name));
            properties.insertBefore(property, next || null);
        }
        Object.entries(attrs).forEach(([key, value]) => property.setAttributeNS(this.w, 'w:' + key, String(value)));
        return property;
    },

    paragraph(prototype, text, keepNext = false) {
        const paragraph = prototype.cloneNode(true);
        // Repeated Word paragraph IDs must not be cloned into new questions.
        Array.from(paragraph.attributes).forEach(attr => {
            if (['paraId', 'textId'].includes(attr.localName)) paragraph.removeAttributeNode(attr);
        });
        const run = this.elements(paragraph, 'r')[0];
        const properties = this.elements(run, 'rPr')[0]?.cloneNode(true);
        run.replaceChildren();
        if (properties) run.appendChild(properties);
        this.clean(text).split('\n').forEach((line, index) => {
            if (index) run.appendChild(paragraph.ownerDocument.createElementNS(this.w, 'w:br'));
            const t = paragraph.ownerDocument.createElementNS(this.w, 'w:t');
            t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
            t.textContent = line;
            run.appendChild(t);
        });
        this.property(paragraph, 'keepNext', { val: keepNext ? '1' : '0' });
        this.property(paragraph, 'keepLines', { val: '1' });
        return paragraph;
    },

    boundary(xml, pattern, keepNext = false) {
        const paragraph = xml.importNode(this.parse(pattern).documentElement, true);
        this.elements(paragraph, 'numPr').forEach(node => node.remove());
        Array.from(paragraph.attributes).forEach(attr => {
            if (['paraId', 'textId'].includes(attr.localName)) paragraph.removeAttributeNode(attr);
        });
        this.property(paragraph, 'spacing', { before: '0', after: '0', line: '20', lineRule: 'exact' });
        this.property(paragraph, 'keepNext', { val: keepNext ? '1' : '0' });
        return paragraph;
    },

    compact(options) {
        // Conservative fit: the source's two-column region has much less room
        // after its original indents. Long options always stay full-width.
        return options.every(option => !option.includes('\n') && option.length <= 24);
    },

    buildParts(results, profile, template) {
        if (template?.format !== 'testmaker-word-template-v1') throw new Error('The school Word template could not be loaded.');
        const questions = this.questions(results);
        for (const name of ['division', 'school', 'heading', 'subject', 'schoolYear', 'grade', 'examType', 'instructions']) {
            if (!this.clean(profile[name])) throw new Error('Enter ' + name.replace(/([A-Z])/g, ' $1').toLowerCase() + ' in Word details before exporting.');
        }
        const xml = this.parse(template.parts['word/document.xml'].data);
        const body = this.elements(xml, 'body')[0];
        const paragraphs = Array.from(body.children).filter(node => node.localName === 'p');
        const questionPattern = paragraphs.find(node => node.textContent.includes('{{QUESTION}}'));
        const optionPatterns = 'ABCD'.split('').map(letter =>
            paragraphs.find(node => node.textContent.includes('{{OPTION_' + letter + '}}')));
        if (!questionPattern || optionPatterns.some(node => !node)) throw new Error('The Word question layout is missing.');
        const signature = paragraphs.find(node => node.textContent === 'PREPARED BY:');
        const marker = xml.createComment('generated exam questions');
        body.insertBefore(marker, questionPattern);
        questionPattern.remove();
        optionPatterns.forEach(node => node.remove());
        // Fill only template slots; question text may itself contain literal {{...}}.
        this.replaceTokens(xml, {
            EXAM_HEADING: profile.heading, SUBJECT: profile.subject, GRADE: profile.grade,
            EXAM_TYPE: profile.examType, INSTRUCTIONS: profile.instructions, PREPARED_BY: profile.preparedBy
        });
        questions.forEach(question => {
            const short = this.compact(question.options);
            body.insertBefore(this.paragraph(questionPattern, question.text, true), marker);
            if (short) body.insertBefore(this.boundary(xml, template.patterns.compactStart, true), marker);
            question.options.forEach((option, index) => {
                const prototype = short
                    ? xml.importNode(this.parse(template.patterns.compactOption).documentElement, true)
                    : optionPatterns[index];
                const p = this.paragraph(prototype, 'ABCD'[index] + '. ' + option, !short && index < 3);
                // Compact column options need room after the original column indent.
                if (short) this.property(p, 'spacing', { after: '0' });
                body.insertBefore(p, marker);
            });
            if (short) body.insertBefore(this.boundary(xml, template.patterns.compactEnd), marker);
        });
        marker.remove();
        if (signature) {
            this.property(signature, 'keepNext', { val: '1' });
            this.property(signature, 'spacing', { before: '240', after: '120' });
            if (!this.clean(profile.preparedBy)) {
                signature.nextElementSibling.remove();
                signature.remove();
            }
        }
        const parts = new Map();
        Object.entries(template.parts).forEach(([name, part]) => {
            const bytes = part.encoding === 'base64'
                ? Uint8Array.from(atob(part.data), char => char.charCodeAt(0))
                : new TextEncoder().encode(part.data);
            parts.set(name, bytes);
        });
        const encoder = new TextEncoder();
        parts.set('word/document.xml', encoder.encode(this.serialize(xml)));
        const header = this.parse(template.parts['word/header2.xml'].data);
        this.replaceTokens(header, { DIVISION: profile.division, SCHOOL: profile.school, SCHOOL_YEAR: profile.schoolYear });
        parts.set('word/header2.xml', encoder.encode(this.serialize(header)));
        const settings = this.parse(template.parts['word/settings.xml'].data);
        let update = this.elements(settings, 'updateFields')[0];
        if (!update) {
            update = settings.createElementNS(this.w, 'w:updateFields');
            // OOXML CT_Settings places updateFields before compatibility settings.
            settings.documentElement.insertBefore(update, this.elements(settings, 'compat')[0] || null);
        }
        update.setAttributeNS(this.w, 'w:val', 'true');
        parts.set('word/settings.xml', encoder.encode(this.serialize(settings)));
        const footer = this.parse(template.parts['word/footer1.xml'].data);
        this.elements(footer, 'fldChar').filter(node => node.getAttributeNS(this.w, 'fldCharType') === 'begin')
            .forEach(node => node.setAttributeNS(this.w, 'w:dirty', 'true'));
        parts.set('word/footer1.xml', encoder.encode(this.serialize(footer)));
        return parts;
    },

    crc32(bytes) {
        let crc = 0xffffffff;
        for (const byte of bytes) {
            crc ^= byte;
            for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
        return (crc ^ 0xffffffff) >>> 0;
    },

    zip(parts) {
        // Standard uncompressed ZIP: avoids a CDN/library and preserves all part
        // bytes, including both school logos. Typical export is under 500 KB.
        const entries = [];
        let offset = 0;
        for (const [path, data] of parts) {
            const name = new TextEncoder().encode(path);
            const local = new Uint8Array(30 + name.length);
            const v = new DataView(local.buffer);
            const crc = this.crc32(data);
            v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true);
            v.setUint16(6, 0x0800, true); v.setUint16(12, 33, true);
            v.setUint32(14, crc, true); v.setUint32(18, data.length, true); v.setUint32(22, data.length, true);
            v.setUint16(26, name.length, true); local.set(name, 30);
            const central = new Uint8Array(46 + name.length);
            const c = new DataView(central.buffer);
            c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
            c.setUint16(8, 0x0800, true); c.setUint16(14, 33, true);
            c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
            c.setUint16(28, name.length, true); c.setUint32(42, offset, true); central.set(name, 46);
            entries.push({ local, data, central });
            offset += local.length + data.length;
        }
        const centralLength = entries.reduce((sum, entry) => sum + entry.central.length, 0);
        const end = new Uint8Array(22);
        const e = new DataView(end.buffer);
        e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true);
        e.setUint32(12, centralLength, true); e.setUint32(16, offset, true);
        return new Blob([...entries.flatMap(entry => [entry.local, entry.data]), ...entries.map(entry => entry.central), end], { type: this.mime });
    },

    async build(results, profile, template = null) {
        if (!template) {
            if (!this.templatePromise) this.templatePromise = fetch(this.templateUrl).then(response => {
                if (!response.ok) throw new Error('Could not load the school Word template. Check your connection and retry DOCX.');
                return response.json();
            }).catch(error => { this.templatePromise = null; throw error; });
            template = await this.templatePromise;
        }
        return this.zip(this.buildParts(results, profile, template));
    },

    filename(profile) {
        return (this.clean(profile.subject + '_' + profile.heading + '_SY' + profile.schoolYear)
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, '_').slice(0, 160) || 'TestMaker_Exam') + '.docx';
    }
};

const ExamDocxUI = {
    storageKey: 'testmaker_word_export_preferences_v1',
    fields: {
        division: 'Schools division', school: 'School', heading: 'Exam heading',
        subject: 'Subject', schoolYear: 'School year', grade: 'Grade',
        examType: 'Test type', instructions: 'Instructions', preparedBy: 'Prepared by (optional)'
    },

    preferences() {
        try { return JSON.parse(localStorage.getItem(this.storageKey)) || {}; } catch { return {}; }
    },

    profileForMetadata(metadata) {
        return ExamDocx.profile(metadata, typeof state !== 'undefined' ? state.schoolYears : [], this.preferences().defaults);
    },

    prepare(results) {
        if (results?.[0] && !results[0].documentProfile) results[0].documentProfile = this.profileForMetadata(results[0]);
    },

    init() {
        const modal = document.createElement('div');
        modal.id = 'docx-details-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', 'School Word template details');
        modal.className = 'no-print fixed inset-0 hidden items-center justify-center bg-black/70 z-[120] p-4';
        modal.innerHTML = '<div class="bg-white text-slate-900 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-6">' +
            '<h3 class="text-xl font-bold mb-2">School Word template</h3>' +
            '<p class="text-sm mb-4">Uses your school header, logos, student details box, Arial text, numbered questions and prepared-by line. Check these details before classroom use.</p>' +
            '<div id="docx-detail-fields" class="grid grid-cols-1 sm:grid-cols-2 gap-3"></div>' +
            '<label class="flex items-center gap-2 text-sm my-4"><input id="docx-auto-export" type="checkbox"> Automatically download DOCX when a complete exam is saved</label>' +
            '<p id="docx-details-status" class="text-sm mb-3" role="status" aria-live="polite"></p>' +
            '<div class="flex flex-wrap gap-2"><button id="docx-download" class="bg-teal-700 text-white px-4 py-2 rounded-lg">Download student DOCX</button>' +
            '<button id="docx-save-details" class="border border-slate-300 px-4 py-2 rounded-lg">Save details</button>' +
            '<button id="docx-close-details" class="border border-slate-300 px-4 py-2 rounded-lg">Close</button></div></div>';
        document.body.appendChild(modal);
        for (const [key, label] of Object.entries(this.fields)) {
            const container = document.createElement('label');
            container.className = 'text-sm block' + (key === 'instructions' ? ' sm:col-span-2' : '');
            container.textContent = label;
            const input = document.createElement(key === 'instructions' ? 'textarea' : 'input');
            input.id = 'docx-field-' + key;
            input.className = 'block border border-slate-300 rounded-lg p-2 w-full mt-1 text-slate-900 bg-white';
            input.maxLength = key === 'instructions' ? 2000 : 240;
            container.appendChild(input);
            document.getElementById('docx-detail-fields').appendChild(container);
        }
        document.getElementById('docx-close-details').onclick = () => this.close();
        document.getElementById('docx-save-details').onclick = () => this.save();
        document.getElementById('docx-download').onclick = () => { if (this.save()) this.download(this.currentResults); };
    },

    open(results = null) {
        this.currentResults = results;
        const metadata = results?.[0] || {};
        const profile = this.profileForMetadata(metadata);
        Object.keys(this.fields).forEach(key => {
            const field = document.getElementById('docx-field-' + key);
            field.value = profile[key] || '';
            field.parentElement.hidden = !results && ['subject', 'heading', 'schoolYear'].includes(key);
        });
        document.getElementById('docx-auto-export').checked = this.preferences().autoExport !== false;
        document.getElementById('docx-download').hidden = !results;
        document.getElementById('docx-details-status').textContent = results
            ? 'Downloads contain student questions and choices only. Word updates the page counters when opened.'
            : 'These defaults apply to new exams. Subject, exam heading and school year come from each saved assessment.';
        document.getElementById('docx-details-modal').classList.remove('hidden');
        document.getElementById('docx-details-modal').classList.add('flex');
    },

    close() {
        document.getElementById('docx-details-modal').classList.add('hidden');
        document.getElementById('docx-details-modal').classList.remove('flex');
    },

    save() {
        try {
            const profile = Object.fromEntries(Object.keys(this.fields).map(key =>
                [key, ExamDocx.clean(document.getElementById('docx-field-' + key).value)]));
            const common = Object.fromEntries(Object.keys(ExamDocx.defaults).map(key => [key, profile[key]]));
            localStorage.setItem(this.storageKey, JSON.stringify({
                defaults: common, autoExport: document.getElementById('docx-auto-export').checked
            }));
            if (this.currentResults) {
                this.currentResults[0].documentProfile = profile;
                const id = this.currentResults[0].assessmentId;
                state.history.filter(entry => entry.data === this.currentResults ||
                    (id && entry.data?.[0]?.assessmentId === id)).forEach(entry => {
                    entry.data[0].documentProfile = { ...profile };
                });
                saveToLocalStorage();
            }
            document.getElementById('docx-details-status').textContent = 'Word details saved.';
            return true;
        } catch (error) {
            document.getElementById('docx-details-status').textContent = 'Could not save Word details: ' + error.message;
            return false;
        }
    },

    status(message) {
        const inline = document.getElementById('docx-export-status');
        if (inline) inline.textContent = message;
        const modal = document.getElementById('docx-details-status');
        if (modal && !document.getElementById('docx-details-modal').classList.contains('hidden')) modal.textContent = message;
    },

    async download(results) {
        try {
            this.prepare(results);
            const snapshot = JSON.parse(JSON.stringify(results));
            const profile = snapshot[0].documentProfile;
            this.status('Preparing your school DOCX…');
            const blob = await ExamDocx.build(snapshot, profile);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = ExamDocx.filename(profile);
            document.body.appendChild(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
            this.status('Student DOCX prepared. If your browser blocked the download, use the DOCX button to retry.');
            return true;
        } catch (error) {
            this.status('DOCX was not downloaded: ' + error.message + ' Your saved exam is unchanged.');
            return false;
        }
    },

    autoExport(results) {
        if (this.preferences().autoExport === false) return;
        // Drafts and partial imports are never silently distributed as student papers.
        try { ExamDocx.questions(results); } catch { return; }
        // Capture the saved exam before any later edits/navigation or slow template fetch.
        const snapshot = JSON.parse(JSON.stringify(results));
        return this.download(snapshot);
    }
};

document.addEventListener('DOMContentLoaded', () => ExamDocxUI.init());
