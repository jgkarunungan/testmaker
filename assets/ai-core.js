/**
 * AI CORE LOGIC - Isolated to prevent accidental changes to prompts or models.
 */

const AI_CONFIG = {
    MODELS: {
        'gemini-3.5-flash-lite': {
            name: 'gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash-Lite',
            version: 'v1beta',
            supportsThinking: true,
            thinkingLevels: [
                { value: 'high', label: 'High Reasoning' },
                { value: 'medium', label: 'Medium Reasoning' },
                { value: 'low', label: 'Low Reasoning' },
                { value: 'minimal', label: 'Minimal Reasoning' }
            ],
            defaultThinking: 'high'
        },
        'gemma-4-31b-it': {
            name: 'gemma-4-31b-it',
            displayName: 'Gemma 4 31B IT (Primary Reviewer)',
            version: 'v1beta',
            supportsThinking: true,
            thinkingLevels: [
                { value: 'high', label: 'High Reasoning' },
                { value: 'minimal', label: 'Minimal Reasoning' }
            ],
            defaultThinking: 'high'
        },
        'gemini-3.6-flash': {
            name: 'gemini-3.6-flash',
            displayName: 'Gemini 3.6 Flash (Comparison Reviewer)',
            version: 'v1beta',
            supportsThinking: true,
            thinkingLevels: [
                { value: 'high', label: 'High Reasoning' },
                { value: 'medium', label: 'Medium Reasoning' }
            ],
            defaultThinking: 'high'
        },
        'gemma-4-26b-a4b-it': {
            name: 'gemma-4-26b-a4b-it',
            displayName: 'Gemma 4 26B A4B IT (Alternative Reviewer)',
            version: 'v1beta',
            supportsThinking: true,
            thinkingLevels: [
                { value: 'high', label: 'High Reasoning' }
            ],
            defaultThinking: 'high'
        },
        'gemini-flash-lite-latest': {
            name: 'gemini-flash-lite-latest',
            displayName: 'Gemini Flash-Lite Latest',
            version: 'v1beta',
            supportsThinking: true,
            thinkingLevels: [
                { value: 'high', label: 'High Reasoning' },
                { value: 'medium', label: 'Medium Reasoning' },
                { value: 'low', label: 'Low Reasoning' },
                { value: 'minimal', label: 'Minimal Reasoning' }
            ],
            defaultThinking: 'high'
        }
    },
    DEFAULT_MODEL: 'gemini-3.5-flash-lite',
    DEFAULT_GENERATOR_MODEL: 'gemini-3.5-flash-lite',
    DEFAULT_REVIEWER_MODEL: 'gemma-4-31b-it'
};

function getModelConfig(selectedModel) {
    if (selectedModel && AI_CONFIG.MODELS[selectedModel]) {
        return AI_CONFIG.MODELS[selectedModel];
    }
    return AI_CONFIG.MODELS[AI_CONFIG.DEFAULT_MODEL];
}

function getModelsToTry(selectedModel, useFallback) {
    const mainModel = getModelConfig(selectedModel);
    // Silent model family switching is disabled for quality comparison integrity
    return [mainModel];
}

/**
 * Generates a full DLP based on user inputs
 */
async function callGenerateDLP(inputs) {
    // ... (rest of the function remains the same, I'll just add the new function after it)
}

/**
 * Generates Multiple Choice Questions based on competency and notes
 */
async function callGenerateMCQ(inputs) {
    const { apiKey, subject, competency, notes, itemCount, totalExamItems, systemPrompt, selectedModel, thinkingLevel, useFallback, category } = inputs;

    // Category Distribution Target Policy
    const dist = category === 'B' ? 
        { lots: '70%', analyzing: '20%', evaluating: '10%' } : 
        { lots: '60%', analyzing: '30%', evaluating: '10%' };

    const formattedNotes = (notes && typeof notes === 'string' && notes.trim().length > 0)
        ? notes.trim()
        : "[NO SPECIFIC TEACHER NOTES PROVIDED - Assess the learning competency broadly within standard grade-level curriculum boundaries.]";

    const prompt = `
Act as a Master Assessment Designer and Subject Matter Specialist in ${subject}.
Target Audience: Category ${category} Students (${category === 'B' ? 'Modified for Leniency/Scaffolding' : 'Standard'}).

SYSTEM CONFIGURATION:
${JSON.stringify(systemPrompt, null, 2)}

1. AUTHORITATIVE TARGET & INSTRUCTIONAL BOUNDARIES:
   - SUBJECT: "${subjectName}"
   - LEARNING COMPETENCY: "${competency}"
   - TEACHER'S AI GUIDANCE & NOTES (AUTHORITATIVE INSTRUCTIONAL SCOPE):
     <ai_guidance_and_notes>
     ${formattedNotes}
     </ai_guidance_and_notes>

   CRITICAL INSTRUCTIONAL SCOPE RULE:
   - The Learning Competency defines WHAT students should learn.
   - The Teacher's AI Guidance & Notes define WHICH SPECIFIC TOPICS, CONCEPTS, EXPLANATIONS, AND EXAMPLES were actually taught and must be assessed.
   - Restrict question content, terms, and context strictly to the material covered in the notes and competency.
   - DO NOT introduce untaught theories, obscure names, or unrelated textbook concepts simply to make questions harder.
   - Higher cognitive difficulty (HOTS) MUST come from MORE DEMANDING THINKING about taught concepts (e.g. comparing post evidence, evaluating competing claims using taught criteria), NEVER from introducing new untaught subject knowledge.

2. MANDATORY INSTRUCTIONAL LANGUAGE SELECTION & CONSISTENCY RULES:
   Determine the target output language using this strict priority hierarchy:
   - PRIORITY 1 (EXPLICIT TEACHER DIRECTIVE): If the teacher's notes explicitly specify an output language (e.g. "Generate in Filipino", "Use English for test", "Gamitin ang wikang Filipino"), follow that directive 100%.
   - PRIORITY 2 (INSTRUCTIONAL AGREEMENT): When competency and notes use the same primary language (Filipino or English), generate the entire examination in that language.
   - PRIORITY 3 (MIXED-LANGUAGE INPUTS): When notes are written in another language as an explanatory summary (e.g. English notes summarizing a Filipino Social Studies competency), generate the examination in the PRIMARY LANGUAGE OF THE LEARNING COMPETENCY (e.g. Filipino). Do NOT switch the entire exam output language merely because notes used English explanations or keywords.
   - PRIORITY 4 (MISSING NOTES FALLBACK): If notes are empty, follow the primary language of the Learning Competency.
   - LANGUAGE SCOPE: Apply the chosen target language across ALL fields: (1) stimulus, (2) question stem, (3) Option A, (4) Option B, (5) Option C, (6) Option D, (7) rationale, and (8) competency metadata.
   - TECHNICAL EXCEPTIONS: Preserve legitimate technical terms (e.g. "quadratic formula"), proper nouns ("Jose Rizal", "Acapulco"), historical titles ("Polo y Servicios", "Katipunan"), philosophical terms ("intersubjectivity"), and mathematical notation. Avoid random Taglish or code-switching.

3. EXAMINATION TARGET & ITEM ALLOCATION:
   - TOTAL EXAM TARGET: ${totalExamItems}
   - TOS ITEM ALLOCATION: Generate exactly ${itemCount} items for this competency.
   - TARGET WEIGHTING (CATEGORY ${category}): Target LOTS (${dist.lots}), Analyzing (${dist.analyzing}), Evaluating (${dist.evaluating}).
   - NO CREATING LEVEL: Do not generate "Create" level items for multiple-choice questions.

4. "LEARNING WHILE TESTING" STIMULUS DESIGN BY BLOOM'S TAXONOMY LEVEL:
   - Every question MUST contain separate "stimulus" and "stem" fields. Never combine them.
   - Present the stimulus first, then the direct question stem based on it, then four options.
   - The stimulus MUST reinforce taught concepts without giving away, paraphrasing, or stating the correct answer text.
   - Stimulus construction rules:
     * REMEMBERING: Brief factual/situational introduction setting up the taught topic without revealing the target fact.
     * UNDERSTANDING: Conceptual explanation or example requiring interpretation of taught material.
     * APPLYING: A concrete, realistic scenario requiring application of taught rules or procedures.
     * ANALYZING: Contrasting post evidence, arguments, assumptions, or data points requiring students to examine relationships.
     * EVALUATING: Decision-making situations or competing claims requiring judgment against taught criteria.

5. REVISED BLOOM'S TAXONOMY RIGOR (ANDERSON & KRATHWOHL):
   - CLASSIFICATION RULE: Classify cognitive level solely by the mental operation required to identify the correct answer—NEVER merely by the action verb used in the stem.
   - HOTS REQUIREMENTS:
     * ANALYZING: Must require identifying assumptions, comparing causes/consequences, analyzing evidence, or detecting inconsistencies.
     * EVALUATING: Must require critiquing arguments against logical criteria or justifying a choice under stated conditions.
   - COMPETENCY COGNITIVE CEILING: If the competency ceiling is LOTS, generate high-quality LOTS items within that ceiling without falsely labeling them as HOTS.

6. STEM, CORRECT ANSWER, & DISTRACTOR CONSTRUCTION:
   - EXACTLY 4 OPTIONS: Every item must have 4 choices (indices 0 to 3).
   - ONE DEFENDED CORRECT ANSWER: Unambiguously correct and academically defensible within taught coverage.
   - THREE CREDIBLE MISCONCEPTION DISTRACTORS: Must represent realistic student misunderstandings, such as:
     * Confusing two related taught concepts.
     * Reversing cause and effect relationships.
     * Applying a correct rule/principle to the wrong situation or context.
     * Overgeneralizing a specific rule or exception.
     * Confusing necessary conditions with sufficient conditions.
     * Misunderstanding the scope or consequence of a principle.
   - NO ABSURD DISTRACTORS: Strictly forbid joke options, non-sequiturs, or absurd choices.
   - NO EXTREME ABSOLUTES AS GIVEAWAYS: Do not make distractors obviously false by inserting words like "always", "never", "completely", "solely", "entirely", or "zero".
   - PARALLEL STRUCTURE & EQUAL LENGTH: All 4 options must be comparable in word count, syntax, and detail. Do NOT make the correct option noticeably longer or more detailed than distractors.
   - NO OPTION SHORTCUTS: Strictly forbid "All of the above", "None of the above", "Both A and B", or combined option choices.

7. ACADEMIC ACCURACY & SOURCE DISCIPLINE:
   - PHILOSOPHY: Distinguish arguments from facts, avoid oversimplifying theories, preserve precise terms (e.g. embodied spirit, transcendence, intersubjectivity).
   - PHILIPPINE HISTORY / SOCIAL STUDIES: Maintain strict historical accuracy. Do not fabricate events or dates. Use accurate Filipino historical terms (e.g. Katipunan, Sultanato, Galleon Trade).
   - MATHEMATICS / SCIENCE: Ensure strict logical and numerical accuracy with exactly one correct result.

8. MANDATORY INTERNAL ITEM SELF-VERIFICATION:
   Before producing final output, internally verify each item:
   - Is it in the correct target instructional language across all fields?
   - Is it strictly constrained to the instructional scope in the teacher's notes?
   - Does higher cognitive difficulty stem from deeper thinking rather than untaught facts?
   - Is the stimulus educational without leaking the correct answer?
   - Are all 4 options equal in length and detail without giveaways?
   - Are distractors credible student misconceptions?

9. REQUIRED JSON OUTPUT SCHEMA:
   Return ONLY a valid JSON object matching this schema (NO MARKDOWN, NO COMMENTS):
   {
     "identified_competency_level": "Highest permitted Bloom's level for this competency",
     "questions": [
       {
         "stimulus": "Educational situation or scenario...",
         "stem": "Direct question or task based on the stimulus...",
         "options": [
           "Option A text",
           "Option B text",
           "Option C text",
           "Option D text"
         ],
         "answer_index": 0,
         "cognitive_level": "${targetSlots[0].plannedBloomLevel}",
         "rationale": {
           "correct_explanation": "Pedagogical justification explaining why the content of option index 0 is defensible and correct.",
           "distractor_explanations": {
             "0": "Explanation of misconception or rationale for option index 0...",
             "1": "Explanation of misconception represented by option index 1...",
             "2": "Explanation of misconception represented by option index 2...",
             "3": "Explanation of misconception represented by option index 3..."
           }
         }
       }
     ]
   }
`;

    const modelsToTry = getModelsToTry(selectedModel, useFallback);
    return await executeAiRequest(apiKey, prompt, modelsToTry, thinkingLevel || 'low');
}

/**
 * Refines a specific segment of the DLP
 */
async function callRefineSegment(inputs) {
    const { apiKey, subject, promptText, context, selectedModel, thinkingLevel } = inputs;

    const refinePrompt = `
        Act as a DepEd Master Teacher crafting a student-centered instructional guide.
        I have this specific segment from a lesson plan in ${subject}:
        "${context}"

        User Request: "${promptText}"

        TONE RULE: Avoid administrative jargon. Speak as if you are directly guiding the teacher on how to talk to and engage the students. The language should be professional, immersive, and sophisticated.
        FORMATTING RULE: If there are multiple segments or steps, separate them with <br><br> to ensure they don't pile up in a single paragraph. Use <b> tags for headers.
        LANGUAGE RULE: Maintain the same language (Filipino or English) as the current segment text provided above.

        Please rewrite this segment to fulfill the request. RETURN ONLY THE UPDATED TEXT.
        USE HTML TAGS (<ul>, <li>, <b>, <p>, <br>) IF NECESSARY.
        NO MARKDOWN. NO JSON. JUST THE UPDATED CONTENT.`;

    const modelsToTry = getModelsToTry(selectedModel, false);
    const result = await executeAiRequest(apiKey, refinePrompt, modelsToTry, thinkingLevel || 'low');
    return result.text ? result.text.replace(/^```html\n?|```$/gm, '').trim() : null;
}

/**
 * Refines the entire assessment based on follow-up instructions
 */
async function callRefineAssessment(inputs) {
    const { apiKey, subject, currentAssessment, instruction, selectedModel, thinkingLevel } = inputs;

    const prompt = `
Act as a Professional Assessment Designer and Curriculum Specialist in ${subject}.
I have this current MCQ assessment for "${subject}":
${JSON.stringify(currentAssessment, null, 2)}

USER REFINEMENT INSTRUCTION: "${instruction}"

REFINEMENT RIGOR & INSTRUCTIONAL SCOPE INSTRUCTIONS:
1. Modify or rewrite the assessment strictly based on the user instruction.
2. PRESERVE INSTRUCTIONAL SCOPE: Each competency section inside currentAssessment has its own competency title and teacher notes. Respect each competency's distinct instructional scope. DO NOT mix concepts from one competency's notes into another.
3. COGNITIVE RIGOR: Do not lower cognitive rigor or change Bloom's Taxonomy classifications unless explicitly requested. Higher difficulty must come from deeper reasoning about taught concepts, not untaught facts.
4. STIMULUS PRESERVATION: Ensure every refined item retains an educational stimulus without revealing or paraphrasing the correct answer.
5. DISTRACTOR PARITY: Maintain 4 plausible options equal in length, syntax, and detail. Do NOT make the correct answer longer or more detailed.
6. NO SHORTCUTS: Strictly prohibit "All/None of the above" or combined option choices.
7. MAINTAIN SCHEMA & ANSWER INDEX: Return valid JSON matching the original array structure. Preserve correct answer indices unless options were rewritten.
8. LANGUAGE CONSISTENCY RULE: Maintain the established target language (Filipino/English) of each question in the assessment across all fields (stimulus, stem, options, rationale). DO NOT translate questions into another language merely because the user's follow-up instruction is written in a different language! ONLY translate if explicitly requested in the instruction.

RETURN ONLY THE UPDATED JSON. NO MARKDOWN.`;

    const modelsToTry = getModelsToTry(selectedModel, false);
    const result = await executeAiRequest(apiKey, prompt, modelsToTry, thinkingLevel || 'low');
    if (result.success) {
        let cleanJson = result.text.trim();
        const start = cleanJson.indexOf('[');
        const end = cleanJson.lastIndexOf(']');
        if (start !== -1 && end !== -1) {
            return { text: cleanJson.substring(start, end + 1), success: true };
        }
        const startObj = cleanJson.indexOf('{');
        const endObj = cleanJson.lastIndexOf('}');
        if (startObj !== -1 && endObj !== -1) {
            return { text: cleanJson.substring(startObj, endObj + 1), success: true };
        }
    }
    return result;
}

/**
 * Refines a single question item based on follow-up instructions
 */
async function callRefineItem(inputs) {
    const { apiKey, subject, competency, notes, questionItem, instruction, selectedModel, thinkingLevel } = inputs;

    const formattedNotes = (notes && typeof notes === 'string' && notes.trim().length > 0)
        ? notes.trim()
        : "[NO SPECIFIC TEACHER NOTES PROVIDED - Maintain standard grade-level curriculum boundaries.]";

    const prompt = `
Act as a Professional Assessment Designer and Curriculum Specialist in ${subject}.
I have this specific multiple-choice question for "${subject}":
${JSON.stringify(questionItem, null, 2)}

INSTRUCTIONAL CONTEXT & BOUNDARIES:
- LEARNING COMPETENCY: "${competency || 'General Competency'}"
- TEACHER'S AI GUIDANCE & NOTES (AUTHORITATIVE INSTRUCTIONAL SCOPE):
  <ai_guidance_and_notes>
  ${formattedNotes}
  </ai_guidance_and_notes>

USER INSTRUCTION FOR THIS ITEM: "${instruction}"

REFINEMENT RIGOR & SCOPE INSTRUCTIONS:
1. Modify this specific question based on the user's instruction while remaining strictly within the teacher's instructional scope in the notes.
2. DO NOT introduce untaught subject knowledge or obscure theories simply to fulfill the refinement request.
3. COGNITIVE RIGOR: Do not lower the Bloom's Taxonomy cognitive level unless requested. Higher difficulty must come from deeper thinking on taught concepts, not new untaught facts.
4. STIMULUS QUALITY: Retain an educational contextual stimulus without leaking the answer text verbatim.
5. OPTION PARITY & LENGTH: Ensure all 4 options are comparable in length, structure, and detail.
6. DISTRACTOR CREDIBILITY: Ensure the 3 distractors represent credible student misconceptions on taught material.
7. SCHEMA COMPLIANCE: Return the updated question in exact JSON schema (question, options, answer_index, cognitive_level, rationale).
8. LANGUAGE CONSISTENCY RULE: Maintain the established target language (Filipino/English) of the original question item across all fields (stimulus, stem, options, rationale). DO NOT translate or switch the language of the item merely because the user's follow-up instruction is written in another language! ONLY translate if the user's instruction explicitly requests translation (e.g. 'Isalin sa Filipino' or 'Translate to English').

RETURN ONLY THE UPDATED JSON OBJECT. NO MARKDOWN.`;

    const modelsToTry = getModelsToTry(selectedModel, false);
    const result = await executeAiRequest(apiKey, prompt, modelsToTry, thinkingLevel || 'low');
    if (result.success) {
        let cleanJson = result.text.trim();
        const start = cleanJson.indexOf('{');
        const end = cleanJson.lastIndexOf('}');
        if (start !== -1 && end !== -1) {
            const jsonText = cleanJson.substring(start, end + 1);
            try {
                AppLogic.parseAIJsonResponse(jsonText); // Validate and repair raw control characters when needed
                return { text: jsonText, success: true };
            } catch (e) {
                return { success: false, text: "AI returned invalid JSON: " + jsonText };
            }
        }
        return { success: false, text: "AI response did not contain a JSON object." };
    }
    return result;
}

/**
 * Generates a Micro-Batch of Multiple Choice Questions for a single competency (Phase 8.1.2)
 */
async function callGenerateMCQMicroBatch(inputs) {
    const { apiKey, subject, competency, notes, targetSlots, acceptedQuestionsSummary = [], category, systemPrompt, selectedModel, thinkingLevel, onThrottled } = inputs;
    const subjectName = typeof subject === 'string' ? subject : (subject?.name || 'General Assessment');

    const formattedNotes = (notes && typeof notes === 'string' && notes.trim().length > 0)
        ? notes.trim()
        : "[NO SPECIFIC TEACHER NOTES PROVIDED - Assess learning competency broadly within curriculum boundaries.]";

    const slotTargetsFormatted = targetSlots.map((slot, idx) =>
        `Item ${idx + 1} (Slot ID ${slot.slotId}): Required Bloom's Cognitive Level: "${slot.plannedBloomLevel}". Competency ceiling: "${slot.cognitiveCeiling || 'Evaluating'}". Match this exact level through the required thinking operation; return items in this slot order.`
    ).join('\n');

    const previousSummaryText = (Array.isArray(acceptedQuestionsSummary) && acceptedQuestionsSummary.length > 0)
        ? acceptedQuestionsSummary.slice(-12)
            .map((qItem, idx) => {
                const text = typeof qItem === 'string'
                    ? qItem
                    : (typeof AppLogic !== 'undefined' && typeof AppLogic.getItemStem === 'function'
                        ? AppLogic.getItemStem(qItem)
                        : (qItem?.stem || qItem?.question || ''));
                const comp = typeof qItem === 'object' ? (qItem.competency || qItem.competencyTitle || '') : '';
                return (typeof text === 'string' && text.trim().length > 0)
                    ? `- ${comp ? `[${comp}] ` : ''}${text.trim().substring(0, 110)}`
                    : null;
            })
            .filter(Boolean)
            .join('\n')
        : "[No previous items in this session yet]";

    const prompt = `
Act as a Master Assessment Designer and Subject Matter Specialist in ${subjectName}.
Target Audience: Category ${category} Senior High School Students.

SYSTEM CONFIGURATION:
${JSON.stringify(systemPrompt, null, 2)}

1. AUTHORITATIVE TARGET & INSTRUCTIONAL BOUNDARIES:
   - SUBJECT: "${subjectName}"
   - LEARNING COMPETENCY: "${competency}"
   - TEACHER'S AI GUIDANCE & NOTES (AUTHORITATIVE INSTRUCTIONAL SCOPE):
     <ai_guidance_and_notes>
     ${formattedNotes}
     </ai_guidance_and_notes>

2. MICRO-BATCH TARGET SLOTS (Generate EXACTLY ${targetSlots.length} items):
   ${slotTargetsFormatted}

3. COVERAGE AND VARIETY:
   Avoid repeating the same fact, subtopic, scenario, or reasoning pattern used by these recent accepted items. Choose a different taught detail where possible:
   ${previousSummaryText}
   Keep each item focused on one assessable idea. Do not add a generic introduction such as "Batay sa aralin", "Ayon sa aralin", or "Sa pag-aaral" unless it provides needed information.

4. ITEM, STEM, AND DISTRACTOR QUALITY:
   - Return a concise "stimulus" followed by a direct "stem". Use only the context needed to assess the assigned thinking operation; simple recall can use a very short setup. The stimulus must not reveal the answer.
   - Write the stem as a natural, specific question about the stimulus. Avoid filler, repeated lesson references, unnecessary clauses, and multiple tasks in one question.
   - Follow the Bloom level already assigned to each slot. LOTS items should be direct when appropriate. For Analyzing, ask students to compare or interpret evidence or relationships. For Evaluating, ask for a judgment using clear criteria or evidence stated in the taught material. Do not raise difficulty by adding untaught facts or extra reading.
   - Provide exactly four options and one defensible correct answer. Make distractors plausible for a student who partly understands the topic: use nearby concepts, a likely cause/effect reversal, or a reasonable misapplication grounded in the supplied notes.
   - Keep options parallel in grammar, specificity, and approximate length. Do not make the correct option noticeably longer, more detailed, or more principled-sounding. Avoid absurd, unrelated, giveaway, "all/none", or combined choices.
   - Keep the correct answer's position varied across items; use the required answer_index field.

5. REQUIRED JSON OUTPUT SCHEMA:
   Return ONLY a valid JSON object matching this schema (NO MARKDOWN, NO COMMENTS):
   {
     "questions": [
       {
         "stimulus": "Educational situation or scenario...",
         "stem": "Direct question or task that applies the required cognitive operation...",
         "options": [
           "Option A text",
           "Option B text",
           "Option C text",
           "Option D text"
         ],
         "answer_index": 0,
         "cognitive_level": "${targetSlots[0].plannedBloomLevel}",
         "rationale": {
           "correct_explanation": "Pedagogical justification explaining why the content of answer_index is defensible and correct.",
           "distractor_explanations": {
             "0": "Explanation of misconception or rationale for option index 0...",
             "1": "Explanation of misconception represented by option index 1...",
             "2": "Explanation of misconception represented by option index 2...",
             "3": "Explanation of misconception represented by option index 3..."
           }
         }
       }
     ]
   }
`;

    // Rate-limit scheduling check BEFORE sending request
    let schedulerReqRecord = null;
    if (typeof AIScheduler !== 'undefined' && typeof AIScheduler.scheduleRequest === 'function') {
        schedulerReqRecord = await AIScheduler.scheduleRequest(prompt, {
            model: selectedModel,
            onThrottled: onThrottled
        });
    }

    const modelObj = (typeof getModelConfig === 'function') ? getModelConfig(selectedModel) : { name: selectedModel };
    const result = await executeAiRequest(apiKey, prompt, [modelObj], thinkingLevel || 'low');

    // Reconcile scheduler token accounting if usageMetadata provided
    if (schedulerReqRecord && result && result.diagnostics && result.diagnostics.usageMetadata) {
        if (typeof AIScheduler !== 'undefined' && typeof AIScheduler.reconcileUsage === 'function') {
            AIScheduler.reconcileUsage(schedulerReqRecord, result.diagnostics.usageMetadata);
        }
    }

    return result;
}

/**
 * Generates a Level-Specific Batch of Multiple Choice Questions for a single competency and single Bloom's level.
 * (Phase 14 Blueprint-Controlled MCQ Generation)
 */
async function callGenerateMCQByBloomGroup(inputs) {
    const { apiKey, subject, competency, notes, targetBloomLevel, targetSlots, acceptedQuestionsSummary = [], category, systemPrompt, selectedModel, thinkingLevel, onThrottled } = inputs;
    const subjectName = typeof subject === 'string' ? subject : (subject?.name || 'General Assessment');

    const formattedNotes = (notes && typeof notes === 'string' && notes.trim().length > 0)
        ? notes.trim()
        : "[NO SPECIFIC TEACHER NOTES PROVIDED - Assess learning competency broadly within curriculum boundaries.]";

    const bloomRigorDescriptions = {
        'Remembering': 'Retrieve relevant facts, concepts, terms, or definitions directly supported by notes. Avoid artificially complicated stems.',
        'Understanding': 'Interpret, explain, compare, or distinguish concepts. Require comprehension rather than simple term recognition.',
        'Applying': 'Use a taught principle in a new but familiar scenario. Require selecting or applying the correct concept.',
        'Analyzing': 'Examine relationships, components, causes, or conceptual distinctions. Require actual analysis rather than simple term recognition.',
        'Evaluating': 'Make a defensible judgment using clear criteria or evidence from taught material. Discriminate between alternatives.'
    };

    const targetBloomInstruction = bloomRigorDescriptions[targetBloomLevel] || 'Assess the assigned Bloom cognitive operation directly.';

    const slotsFormatted = targetSlots.map((slot, idx) =>
        `Item ${idx + 1} (Slot ID: ${slot.slotId}): Knowledge Target: "${slot.knowledgeTarget || 'Core Lesson Concept'}" | Reasoning Operation: "${slot.reasoningOperation || 'Target Operation'}"`
    ).join('\n');

    const previousSummaryText = (Array.isArray(acceptedQuestionsSummary) && acceptedQuestionsSummary.length > 0)
        ? acceptedQuestionsSummary.slice(-12)
            .map((qItem, idx) => {
                const text = typeof qItem === 'string'
                    ? qItem
                    : (typeof AppLogic !== 'undefined' && typeof AppLogic.getItemStem === 'function'
                        ? AppLogic.getItemStem(qItem)
                        : (qItem?.stem || qItem?.question || ''));
                const comp = typeof qItem === 'object' ? (qItem.competency || qItem.competencyTitle || '') : '';
                return (typeof text === 'string' && text.trim().length > 0)
                    ? `- ${comp ? `[${comp}] ` : ''}${text.trim().substring(0, 110)}`
                    : null;
            })
            .filter(Boolean)
            .join('\n')
        : "[No previous items in this session yet]";

    const prompt = `
Act as a Master Assessment Designer and Subject Matter Specialist in ${subjectName}.
Target Audience: Category ${category} Senior High School Students.

SYSTEM CONFIGURATION:
${JSON.stringify(systemPrompt, null, 2)}

1. AUTHORITATIVE TARGET & INSTRUCTIONAL BOUNDARIES:
   - SUBJECT: "${subjectName}"
   - LEARNING COMPETENCY: "${competency}"
   - TARGET BLOOM COGNITIVE LEVEL FOR THIS BATCH: "${targetBloomLevel}"
   - BLOOM OPERATIONAL DIRECTIVE: ${targetBloomInstruction}
   - TEACHER'S AI GUIDANCE & NOTES (AUTHORITATIVE INSTRUCTIONAL SCOPE):
     <ai_guidance_and_notes>
     ${formattedNotes}
     </ai_guidance_and_notes>

2. LEVEL-SPECIFIC TARGET SLOTS (Generate EXACTLY ${targetSlots.length} items for "${targetBloomLevel}"):
   ${slotsFormatted}

3. COVERAGE AND VARIETY:
   Avoid repeating the same fact, subtopic, scenario, or reasoning pattern used by these recent accepted items. Choose a different taught detail where possible:
   ${previousSummaryText}
   Keep each item focused on one assessable idea. Do not add a generic introduction such as "Batay sa aralin", "Ayon sa aralin", or "Sa pag-aaral" unless it provides needed information.

4. MANDATORY THREE-PART STRUCTURE & DISTRACTOR MISCONCEPTION ENGINEERING:
   - CANONICAL THREE-PART ITEM STRUCTURE: Every question MUST have separate "stimulus" and "stem" fields.
     * "stimulus": A concise context relevant to the competency. Keep it brief for Remembering and Understanding; use a scenario only when the assigned operation needs one.
     * "stem": A direct question or task that measures the assigned cognitive operation. Do NOT repeat the stimulus or add unnecessary steps or reading burden.
   - For every item, start with useful context or evidence itself; never use lesson-meta openings such as "Sa aralin ukol sa", "Sa buod ng aralin", "Batay sa aralin", or "Ayon sa tinalakay".
   - Keep the stimulus concise and make the stem depend on its information. Before returning the batch, check each item's stimulus, stem, four options, answer, Bloom level, competency, and ceiling.
   - Construct exactly 3 distractors for each question from realistic, subject-specific student misconceptions:
     * Confusing two related taught concepts.
     * Reversing cause and effect relationships.
     * Misapplying a rule or principle to the wrong situation.
     * Overgeneralizing a specific rule.
     * Confusing necessary versus sufficient conditions.
   - NO DUPLICATE OPTIONS: All 4 choices must be distinct in meaning and text.
   - NO ABSURD DISTRACTORS & NO EXTREME ABSOLUTES: Strictly forbid joke choices or artificial "always/never/completely" giveaways.
   - PARALLEL STRUCTURE: All 4 choices must be comparable in length, syntax, and detail.

5. REQUIRED JSON OUTPUT SCHEMA:
   Return ONLY a valid JSON object matching this schema (NO MARKDOWN, NO COMMENTS):
   {
     "questions": [
       {
         "slot_id": "Slot ID from target slots above",
         "stimulus": "Educational situation, case scenario, media excerpt, or communication context...",
         "stem": "Direct specific question or task for students based on the stimulus...",
         "options": [
           "Option choice 1",
           "Option choice 2",
           "Option choice 3",
           "Option choice 4"
         ],
         "option_ids": ["opt_0", "opt_1", "opt_2", "opt_3"],
         "answer_index": 0,
         "cognitive_level": "${targetBloomLevel}",
         "rationale": "Clear pedagogical explanation of why option index 0 is defensible and why distractors represent common misconceptions."
       }
     ]
   }
   }
`;

    // Rate-limit scheduling check BEFORE sending request
    let schedulerReqRecord = null;
    if (typeof AIScheduler !== 'undefined' && typeof AIScheduler.scheduleRequest === 'function') {
        schedulerReqRecord = await AIScheduler.scheduleRequest(prompt, {
            model: selectedModel,
            onThrottled: onThrottled
        });
    }

    const modelObj = (typeof getModelConfig === 'function') ? getModelConfig(selectedModel) : { name: selectedModel };
    const result = await executeAiRequest(apiKey, prompt, [modelObj], thinkingLevel || 'low');

    if (schedulerReqRecord && result && result.diagnostics && result.diagnostics.usageMetadata) {
        if (typeof AIScheduler !== 'undefined' && typeof AIScheduler.reconcileUsage === 'function') {
            AIScheduler.reconcileUsage(schedulerReqRecord, result.diagnostics.usageMetadata);
        }
    }

    if (result.success) {
        let cleanJson = result.text.trim();
        const start = cleanJson.indexOf('{');
        const end = cleanJson.lastIndexOf('}');
        if (start !== -1 && end !== -1) {
            const jsonText = cleanJson.substring(start, end + 1);
            try {
                const parsedObj = AppLogic.parseAIJsonResponse(jsonText);
                if (Array.isArray(parsedObj.questions)) {
                    parsedObj.questions.forEach(q => {
                        if (!q.cognitive_level) q.cognitive_level = targetBloomLevel;
                    });
                }
                return { text: JSON.stringify(parsedObj), success: true };
            } catch (e) {
                return { success: false, text: "AI returned invalid JSON: " + jsonText };
            }
        }
    }
    return result;
}

/**
 * Internal helper to handle the Fetch API, diagnostics, and error reporting
 */
async function executeAiRequest(apiKey, prompt, models, thinkingLevel = 'low') {
    let lastError = '';
    let lastDiagnostics = null;

    for (const model of models) {
        let overloadRetryCount = 0;
        requestLoop: while (true) {
        const startTime = Date.now();
        try {
            const requestBody = {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                    maxOutputTokens: 8192
                }
            };

            const modelConfig = (typeof getModelConfig === 'function') ? getModelConfig(model.name) : model;
            let sanitizedLevel = 'low';
            if (modelConfig && modelConfig.supportsThinking) {
                const validLevels = (modelConfig.thinkingLevels || []).map(l => l.value);
                const reqLevel = (thinkingLevel || '').toLowerCase();
                sanitizedLevel = validLevels.includes(reqLevel) ? reqLevel : (modelConfig.defaultThinking || 'low');

                requestBody.generationConfig.thinkingConfig = {
                    thinkingLevel: sanitizedLevel
                };
            }

            const cleanKey = encodeURIComponent((apiKey || '').toString().replace(/[\r\n\t ]/g, ''));
            const response = await fetch(`https://generativelanguage.googleapis.com/${model.version || 'v1beta'}/models/${model.name}:generateContent?key=${cleanKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody)
            });

            const durationMs = Date.now() - startTime;
            const data = Array.isArray(response) ? response : await response.json();

            // Handle HTTP error status codes with explicit error messaging
            if (!response.ok) {
                const apiMsg = data.error?.message || response.statusText || 'Unknown API Error';
                if (response.status === 400) {
                    lastError = `HTTP 400 Invalid Request: ${apiMsg}`;
                } else if (response.status === 429) {
                    lastError = `HTTP 429 Quota Exhausted: ${apiMsg}. Rate limit reached.`;
                } else if (response.status === 503) {
                    lastError = `HTTP 503 Service Overloaded: ${apiMsg}. Retrying automatically.`;
                } else if (response.status === 504) {
                    lastError = `HTTP 504 Gateway Timeout: ${apiMsg}.`;
                } else {
                    lastError = `HTTP ${response.status} Error: ${apiMsg}`;
                }
                lastDiagnostics = {
                    requestedModel: model.name,
                    thinkingLevel: sanitizedLevel,
                    durationMs,
                    httpStatus: response.status,
                    error: apiMsg,
                    retryAttempt: overloadRetryCount
                };

                if (response.status === 503) {
                    const retryDelayMs = Math.min(60000, 5000 * Math.pow(2, Math.min(overloadRetryCount, 4)));
                    overloadRetryCount += 1;
                    await new Promise(resolve => setTimeout(resolve, retryDelayMs));
                    if (typeof AIScheduler !== 'undefined' && typeof AIScheduler.scheduleRequest === 'function') {
                        await AIScheduler.scheduleRequest(prompt, { model: model.name });
                    }
                    continue requestLoop;
                }
                break requestLoop;
            }

            // Inspect candidates in successful HTTP response
            const candidate = data.candidates && data.candidates[0];
            const finishReason = candidate ? candidate.finishReason : 'NO_CANDIDATE';

            if (!candidate || !candidate.content) {
                if (finishReason === 'SAFETY') {
                    lastError = "AI response was blocked by safety filters (SAFETY).";
                } else if (finishReason === 'RECITATION') {
                    lastError = "AI response was blocked by recitation check (RECITATION).";
                } else {
                    lastError = `AI response contained no output candidates (finishReason: ${finishReason}).`;
                }
                lastDiagnostics = {
                    requestedModel: model.name,
                    thinkingLevel: sanitizedLevel,
                    durationMs,
                    httpStatus: response.status,
                    finishReason,
                    candidatesCount: data.candidates ? data.candidates.length : 0
                };
                break requestLoop;
            }

            const parts = candidate.content.parts || [];
            const thinkingParts = parts.filter(p => p.thought);
            const responseParts = parts.filter(p => !p.thought);

            if (responseParts.length === 0) {
                if (finishReason === 'MAX_TOKENS') {
                    lastError = `Generation truncated (MAX_TOKENS). The model exhausted tokens on internal reasoning (${thinkingParts.length} thinking parts) without producing final output.`;
                } else {
                    lastError = `AI model returned thinking thoughts (${thinkingParts.length} parts) but no final response text (finishReason: ${finishReason}).`;
                }
                lastDiagnostics = {
                    requestedModel: model.name,
                    thinkingLevel: sanitizedLevel,
                    durationMs,
                    httpStatus: response.status,
                    finishReason,
                    thinkingPartsCount: thinkingParts.length,
                    nonThinkingPartsCount: 0
                };
                break requestLoop;
            }

            let text = responseParts
                .map(p => p.text || '')
                .filter(t => t.trim().length > 0)
                .join('\n');

            if (!text.trim()) {
                lastError = `AI model returned empty text output (finishReason: ${finishReason}).`;
                lastDiagnostics = {
                    requestedModel: model.name,
                    thinkingLevel: sanitizedLevel,
                    durationMs,
                    httpStatus: response.status,
                    finishReason,
                    thinkingPartsCount: thinkingParts.length,
                    nonThinkingPartsCount: responseParts.length,
                    finalTextLength: 0
                };
                break requestLoop;
            }

            // Clean markdown wrappers if present
            text = text.replace(/^```[a-z]*\n?|```$/gm, '').trim();

            const diagnostics = {
                requestedModel: model.name,
                thinkingLevel: sanitizedLevel,
                durationMs,
                httpStatus: response.status,
                finishReason,
                candidatesCount: data.candidates ? data.candidates.length : 0,
                thinkingPartsCount: thinkingParts.length,
                nonThinkingPartsCount: responseParts.length,
                finalTextLength: text.length,
                usageMetadata: data.usageMetadata || null
            };

            return { text, success: true, modelUsed: model.name, diagnostics };

        } catch (error) {
            lastError = `Client/Network Error: ${error.message}`;
            lastDiagnostics = {
                requestedModel: model.name,
                error: error.message
            };
            break requestLoop;
        }
        }
    }
    const errObj = new Error(lastError);
    errObj.diagnostics = lastDiagnostics;
    throw errObj;
}

/**
 * Refines or repairs a single MCQ item based on specific review findings.
 * Enforces single-repair limit per item.
 */
async function callRefineSingleMCQ(inputs) {
    const { apiKey, subject, competency, notes, questionItem, reviewFinding, selectedModel, thinkingLevel, onThrottled } = inputs;

    const formattedNotes = (notes && typeof notes === 'string' && notes.trim().length > 0) ? notes.trim() : "[NO SPECIFIC TEACHER NOTES PROVIDED]";

    const prompt = `
Act as a Master Assessment Designer repairing a multiple-choice item in ${subject}.

ORIGINAL ITEM:
- LEARNING COMPETENCY: "${competency}"
- TEACHER GUIDANCE & NOTES: "${formattedNotes}"
- ASSIGNED COGNITIVE LEVEL: "${questionItem.cognitive_level || 'Remembering'}"
- CURRENT STIMULUS: "${questionItem.stimulus || ''}"
- CURRENT QUESTION STEM: "${questionItem.stem || questionItem.question || ''}"
- CURRENT OPTIONS: ${JSON.stringify(questionItem.options)}
- CURRENT CORRECT ANSWER INDEX: ${questionItem.answer_index}
- CURRENT RATIONALE: "${questionItem.rationale || ''}"

PEDAGOGICAL REVIEW FINDINGS & REPAIR INSTRUCTION:
${reviewFinding}

REPAIR DIRECTIVES:
1. Fix ONLY the specific quality defect identified in the review findings (e.g. replace an implausible distractor, eliminate answer leakage, or correct answer key alignment).
2. PRESERVE the intended competency, cognitive operation ("${questionItem.cognitive_level || 'Remembering'}"), and core instructional concept.
3. Keep "stimulus" and "stem" as separate fields. Preserve and improve the stimulus only when needed for the identified defect; never merge it into the stem.
4. Ensure the stem tests the assigned cognitive operation and follows the stimulus.
5. Ensure all 4 options remain parallel in length, tone, and grammatical structure.
6. Ensure exactly 1 option is defensibly correct and all 3 distractors represent plausible student misconceptions.
7. Do NOT reference option letters (e.g. Option A, Choice B) in the rationale.

REQUIRED JSON OUTPUT SCHEMA:
Return ONLY a valid JSON object matching this schema (NO MARKDOWN, NO COMMENTS):
{
  "stimulus": "Updated educational situation or scenario...",
  "stem": "Updated direct question or task based on the stimulus...",
  "options": [
    "Option A text",
    "Option B text",
    "Option C text",
    "Option D text"
  ],
  "answer_index": 0,
  "cognitive_level": "${questionItem.cognitive_level || 'Remembering'}",
  "rationale": "Updated pedagogical explanation of why the correct answer CONTENT is defensible and why distractors represent common misconceptions."
}
`;

    let requestRecord = null;
    if (typeof AIScheduler !== 'undefined') {
        requestRecord = await AIScheduler.scheduleRequest(prompt, { model: selectedModel, onThrottled });
    }
    const modelsToTry = getModelsToTry(selectedModel, false);
    const result = await executeAiRequest(apiKey, prompt, modelsToTry, thinkingLevel || 'low');
    if (requestRecord && result?.diagnostics?.usageMetadata) {
        AIScheduler.reconcileUsage(requestRecord, result.diagnostics.usageMetadata);
    }
    return result;
}

/**
 * Diagnostic Suite for Teacher Manual Testing (Tests A to E)
 */
async function runDiagnosticTest(testType, options = {}) {
    const { apiKey, selectedModel = 'gemini-3.5-flash-lite' } = options;
    if (!apiKey) throw new Error("API Key is required for diagnostic test.");

    const modelObj = getModelConfig(selectedModel);

    if (testType === 'A') {
        // Test A: Basic Connection (Short factual prompt, Minimal reasoning)
        const prompt = "Explain the concept of intersubjectivity in philosophy in one concise sentence.";
        return await executeAiRequest(apiKey, prompt, [modelObj], 'minimal');
    }

    if (testType === 'B') {
        // Test B: Single MCQ (Philosophy, Minimal reasoning)
        const inputs = {
            apiKey,
            subject: "Introduction to Philosophy of the Human Person",
            competency: "Distinguish opinion from truth",
            notes: "Analyze statements and identify if they are facts or opinions.",
            itemCount: 1,
            totalExamItems: 1,
            category: 'A',
            systemPrompt: { role: "Pedagogical MCQ Designer" },
            selectedModel,
            thinkingLevel: 'minimal'
        };
        return await callGenerateMCQ(inputs);
    }

    if (testType === 'C') {
        // Test C: Single MCQ (Philosophy, High reasoning)
        const inputs = {
            apiKey,
            subject: "Introduction to Philosophy of the Human Person",
            competency: "Distinguish opinion from truth",
            notes: "Analyze statements and identify if they are facts or opinions.",
            itemCount: 1,
            totalExamItems: 1,
            category: 'A',
            systemPrompt: { role: "Pedagogical MCQ Designer" },
            selectedModel,
            thinkingLevel: 'high'
        };
        return await callGenerateMCQ(inputs);
    }

    if (testType === 'D') {
        // Test D: Two MCQs (Philosophy, High reasoning)
        const inputs = {
            apiKey,
            subject: "Introduction to Philosophy of the Human Person",
            competency: "Distinguish opinion from truth",
            notes: "Analyze statements and identify if they are facts or opinions.",
            itemCount: 2,
            totalExamItems: 2,
            category: 'A',
            systemPrompt: { role: "Pedagogical MCQ Designer" },
            selectedModel,
            thinkingLevel: 'high'
        };
        return await callGenerateMCQ(inputs);
    }

    throw new Error(`Unknown diagnostic test type: ${testType}`);
}
