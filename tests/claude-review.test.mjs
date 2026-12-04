import test from 'node:test';
import assert from 'node:assert/strict';
import {SYSTEM_PROMPT, parseClaudeReview} from '../lib/claude-adapter.mjs';
import {handleReview, modelConfig} from '../lib/imaging-review.mjs';

const ending = 'Preliminary AI suggestion. Verify against the original study; not a formal radiology interpretation.';
const responseFor = report => ({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(report)}]});

test('hosted Claude accepts approved images and returns a normalized preliminary report', async t => {
 const env = {ANTHROPIC_API_KEY:'mock-api-key', IMAGING_REVIEW_ACCESS_TOKEN:'mock-review-code'};
 assert.equal(modelConfig(true, {}).endpointConfigured, false);
 assert.equal(modelConfig(true, {ANTHROPIC_API_KEY:'mock-api-key'}).endpointConfigured, false);
 assert.equal(modelConfig(true, env).model, 'claude-haiku-5-5');
 assert.equal(modelConfig(false, {...env,IMAGING_PROVIDER:'medgemma'}).provider, 'medgemma');
 const req = {
  method:'POST', headers:{'content-type':'application/json'},
  body:{consent:true, modality:'X-ray', request:'Synthetic image', context:'Synthetic teaching example', frames:[{time:0,image:'data:image/jpeg;base64,/9j/4AAQ'}]}
 };
 const run = () => handleReview(req,{hosted:true,env,send:(status,body)=>({status,body})});
 const mock = t.mock.method(globalThis,'fetch',async (url,options)=>{
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  assert.equal(options.headers['x-api-key'],'mock-api-key');
  const data = JSON.parse(options.body);
  assert.equal(data.messages[0].content[2].source.data,'/9j/4AAQ');
  assert.equal(data.system,SYSTEM_PROMPT);
  assert.match(data.messages[0].content[0].text,/Clinical context: Synthetic teaching example/);
  assert.deepEqual(data.output_config.format.schema.required,['summary','limitations','annotations']);
  return Response.json({stop_reason:'end_turn', content:[{type:'text', text:JSON.stringify({
   summary:'Synthetic teaching image. '+ending, limitations:'One frame',
   annotations:[{frame:0,label:'Point',kind:'anatomy',x:0.25,y:0.75},{frame:1,label:'Invalid',kind:'finding',x:0.25,y:0.75}]
  })}]});
 });
 assert.equal((await run()).status,401);
 req.headers['x-imaging-review-token']='mock-review-code';
 req.body.consent=false;
 assert.equal((await run()).status,400);
 assert.equal(mock.mock.callCount(),0);
 req.body.consent=true;
 const {status,body} = await run();
 assert.equal(status,200);
 assert.deepEqual(Object.keys(body),['summary','limitations','annotations']);
 assert.ok(body.summary.endsWith(ending));
 assert.deepEqual(body.annotations,[{frame:0,label:'Point',kind:'anatomy',x:.25,y:.75}]);
 assert.equal(mock.mock.callCount(),1);
});

test('an eight-frame result preserves asymmetric fractions and rejects invalid coordinates', () => {
 const last = {frame:7,label:'Aortic arch',kind:'anatomy',x:.81,y:.23};
 const first = {...last,frame:0,x:.12,y:.79};
 const report = {summary:'Two landmarks are visible. '+ending,limitations:'Only sampled frames.',annotations:[
  last,first,{...last,frame:8},{...last,frame:-1},{...last,x:1.01},{...last,y:-.01},
  {...last,x:'.81'},{...last,label:'One two three four five six'}
 ]};
 const parsed = parseClaudeReview(responseFor(report),8);
 assert.deepEqual(parsed.annotations,[last,first]);
 const width=768, height=432;
 assert.deepEqual(parsed.annotations.map(({x,y})=>[Math.round(x*width),Math.round(y*height)]),[[622,99],[92,341]]);
 assert.equal(parseClaudeReview(responseFor({...report,annotations:Array(12).fill(last)}),8).annotations.length,10);
});

test('refusals stay marker-free and malformed reports are rejected', () => {
 const report = {summary:'De-identify and resubmit the images. '+ending,limitations:'Burned-in identifiers.',annotations:[]};
 assert.deepEqual(parseClaudeReview(responseFor(report),1),report);
 assert.equal(parseClaudeReview(responseFor({...report,summary:'De-identify and resubmit the images.'}),1).summary,
  'De-identify and resubmit the images.\n\n'+ending);
 assert.throws(()=>parseClaudeReview(responseFor({...report,diagnosis:'Unexpected field'}),1));
 assert.throws(()=>parseClaudeReview({...responseFor(report),stop_reason:'max_tokens'},1),/ran out of space/);
 assert.throws(()=>parseClaudeReview({...responseFor(report),stop_reason:'refusal'},1),/declined/);
});
