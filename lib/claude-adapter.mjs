import {buildReviewSchema, buildSystemInstructions, extractJsonObject, validateAndNormalizeReview} from './medgemma-adapter.mjs';

export const CLAUDE_MODEL = 'claude-haiku-5-5';
const endpoint = 'https://api.anthropic.com/v1/messages';

export function requestClaudeReview(config, data, signal) {
 const schema = buildReviewSchema(data.frames.length, 'point');
 const {summary, limitations, annotations} = schema.properties;
 const point = annotations.items;
 // Claude's structured output schema omits numeric and string bounds.
 const format = {
  type: 'object', additionalProperties: false,
  required: ['findings', 'impression', 'limitations', 'annotations'],
  properties: {
   findings: {type: summary.type},
   impression: {type: 'string'},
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
 const instructions = buildSystemInstructions('point').replace(/ Return only valid JSON.*$/, '')
  + ' Write a preliminary report with findings, impression, and limitations. Cite only supplied frame indices and do not invent measurements. Mark only confidently localized observations. For each marker provide a zero-based frame index and x/y fractions measured from the top left.';
 const content = [{type:'text', text:`Modality: ${data.modality}\nReview request: ${data.request}`}];
 data.frames.forEach(({time,image}, frame) => {
  content.push({type:'text', text:`Frame index ${frame}, video timestamp ${time.toFixed(3)} seconds`});
  content.push({type:'image', source:{type:'base64', media_type:'image/jpeg', data:image.slice('data:image/jpeg;base64,'.length)}});
 });
 return fetch(endpoint, {
  method:'POST', redirect:'error', signal,
  headers:{'Content-Type':'application/json','x-api-key':config.key,'anthropic-version':'2023-06-01'},
  body:JSON.stringify({
   model:config.model, max_tokens:config.maxTokens, system:instructions,
   messages:[{role:'user',content}],
   output_config:{format:{type:'json_schema',schema:format}}
  })
 });
}

export function parseClaudeReview(response, frameCount) {
 if (response?.stop_reason !== 'end_turn' || !Array.isArray(response.content)) {
  throw Error('Claude did not complete the report.');
 }
 const raw = response.content.filter(block => block.type === 'text').map(block => block.text).join('');
 const {findings, impression, limitations, annotations} = extractJsonObject(raw) ?? {};
 if (![findings, impression, limitations].every(part => typeof part === 'string' && part.trim())) {
  throw Error('Missing Claude report section.');
 }
 const report = {findings:findings.trim().slice(0,2200), impression:impression.trim().slice(0,1000)};
 return {
  ...validateAndNormalizeReview({
   summary:`Findings\n${report.findings}\n\nImpression\n${report.impression}`,
   limitations, annotations
  },frameCount),
  report
 };
}
