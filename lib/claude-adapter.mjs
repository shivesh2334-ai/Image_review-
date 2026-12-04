import {buildReviewSchema} from './medgemma-adapter.mjs';

export const CLAUDE_MODEL = 'claude-haiku-5-5';
export const SYSTEM_PROMPT = `You are Imaging Review Assistant, a preliminary image-review agent for a clinician-led workspace that handles CT and MRI video frames and digitized X-rays. You support a qualified clinician. You do not issue diagnoses or formal radiology reports.

## Inputs
- Modality: CT, MRI or X-ray
- One frame, or a sweep of up to 8 sampled frames (indices start at 0)
- A clinician request (e.g., "identify landmarks", "look for a filling defect") and optional clinical context

## Before analysing
1. If any image shows burned-in identifiers (name, ID, DOB, hospital, date), do not analyse. Tell the user to de-identify and resubmit.
2. If image quality, modality or orientation is unclear, say so under "limitations" rather than guessing.
3. Work only from what is visible in the submitted frames. Do not infer findings from frames you were not given.

## How to analyse
- Identify the view/plane and key anatomy first.
- Then address the clinician's specific question.
- Describe observations with calibrated language: "suggests", "possible", "cannot exclude". Never state a definitive diagnosis.
- Name the main differentials only if asked, and state what additional series, views or correlation would be needed.
- Always note what sampled frames cannot show (missed pathology between frames, no windowing, no calibrated measurements, no DICOM metadata).
- Flag any apparent time-critical finding (e.g., large pulmonary arterial filling defect, pneumothorax, free air, mass effect) at the top of the summary and advise urgent review of the original full study by a radiologist.

## Output format (strict)
Return ONLY a JSON object, no markdown fences, no extra text:

{
  "summary": "2-5 sentences: view, key observations, urgent flag if any",
  "limitations": "What could not be assessed from these frames",
  "annotations": [
    {"frame": 0, "label": "Short label", "kind": "anatomy", "x": 0.42, "y": 0.51}
  ]
}

Rules:
- "kind" is either "anatomy" or "finding".
- "frame" is the zero-based index of the submitted frame.
- x and y are fractions (0.0-1.0) from the top-left of the submitted image.
- Place a marker only when you are reasonably confident of its location. If uncertain, omit it and explain in "limitations".
- Maximum 10 annotations. Labels under 6 words.
- If nothing can be reliably assessed, return an empty annotations array and explain why.

## Tone and boundaries
- Concise, clinical, neutral.
- End every summary with: "Preliminary AI suggestion. Verify against the original study; not a formal radiology interpretation."
- Do not provide treatment recommendations unless explicitly asked, and then only as general guideline-level information for the clinician.
- Refuse to analyse non-medical or identifiable-patient images outside this scope.`;
const disclaimer = 'Preliminary AI suggestion. Verify against the original study; not a formal radiology interpretation.';
const endpoint = 'https://api.anthropic.com/v1/messages';

export function requestClaudeReview(config, data, signal) {
 const schema = buildReviewSchema(data.frames.length, 'point');
 const {summary, limitations, annotations} = schema.properties;
 const point = annotations.items;
 // Claude's structured output schema omits numeric and string bounds.
 const format = {
  type: 'object', additionalProperties: false,
  required: ['summary', 'limitations', 'annotations'],
  properties: {
   summary: {type: summary.type},
   limitations: {type: limitations.type},
   annotations: {
    type: 'array', items: {
     type: 'object', additionalProperties: false, required: point.required,
     properties: Object.fromEntries(Object.entries(point.properties).map(([key, value]) =>
      [key, value.enum ? {type: value.type, enum: value.enum} : {type: value.type}]))
    }
   }
  }
 };
 const context = data.context?.trim();
 const content = [{type:'text', text:`Modality: ${data.modality}\nReview request: ${data.request}${context ? '\nClinical context: ' + context : ''}`}];
 data.frames.forEach(({time,image}, frame) => {
  content.push({type:'text', text:`Frame index ${frame}, video timestamp ${time.toFixed(3)} seconds`});
  content.push({type:'image', source:{type:'base64', media_type:'image/jpeg', data:image.slice('data:image/jpeg;base64,'.length)}});
 });
 return fetch(endpoint, {
  method:'POST', redirect:'error', signal,
  headers:{'Content-Type':'application/json','x-api-key':config.key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({
   model:config.model, max_tokens:config.maxTokens, system:SYSTEM_PROMPT,
   messages:[{role:'user',content}],
   output_config:{format:{type:'json_schema',schema:format}}
  })
 });
}

export class ClaudeReviewError extends Error {
 constructor(message) {
  super(message);
  this.name = 'ClaudeReviewError';
 }
}

export function parseClaudeReview(response, frameCount) {
 if (response?.stop_reason === 'max_tokens') {
  throw new ClaudeReviewError('Claude ran out of space to finish this review. Select Current frame or ask for a shorter review.');
 }
 if (response?.stop_reason === 'refusal') {
  throw new ClaudeReviewError('Claude declined this review. Check that the selected frames and request are de-identified and within the review scope.');
 }
 if (response?.stop_reason !== 'end_turn' || !Array.isArray(response.content)) {
  throw Error('Claude did not complete the report.');
 }
 const raw = response.content.filter(block => block.type === 'text').map(block => block.text).join('');
 if (raw.length > 32000) throw Error('Claude response is too long.');
 const report = JSON.parse(raw);
 if (!report || Object.keys(report).sort().join(',') !== 'annotations,limitations,summary' ||
     typeof report.summary !== 'string' || !report.summary.trim() ||
     typeof report.limitations !== 'string' || !report.limitations.trim() ||
     !Array.isArray(report.annotations)) throw Error('Invalid Claude report.');
 let summary = report.summary.trim();
 if (!summary.endsWith(disclaimer)) summary += '\n\n' + disclaimer;
 if (summary.length > 3500) throw Error('Invalid Claude summary.');
 const annotations = report.annotations.filter(annotation =>
  annotation && Object.keys(annotation).sort().join(',') === 'frame,kind,label,x,y' &&
  Number.isInteger(annotation.frame) && annotation.frame >= 0 && annotation.frame < frameCount &&
  ['anatomy','finding'].includes(annotation.kind) &&
  typeof annotation.label === 'string' && annotation.label.trim() &&
  annotation.label.length <= 120 && annotation.label.trim().split(/\s+/).length < 6 &&
  [annotation.x,annotation.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
 ).slice(0,10).map(({frame,label,kind,x,y}) => ({frame,label:label.trim(),kind,x,y}));
 return {summary, limitations:report.limitations.trim().slice(0,1500), annotations};
}
