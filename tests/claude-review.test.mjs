import test from 'node:test';
import assert from 'node:assert/strict';
import {handleReview, modelConfig} from '../lib/imaging-review.mjs';

test('hosted Claude accepts approved images and returns a normalized preliminary report', async t => {
 const env = {ANTHROPIC_API_KEY:'mock-api-key', IMAGING_REVIEW_ACCESS_TOKEN:'mock-review-code'};
 assert.equal(modelConfig(true, {}).endpointConfigured, false);
 assert.equal(modelConfig(true, {ANTHROPIC_API_KEY:'mock-api-key'}).endpointConfigured, false);
 assert.equal(modelConfig(true, env).model, 'claude-haiku-5-5');
 assert.equal(modelConfig(false, {...env,IMAGING_PROVIDER:'medgemma'}).provider, 'medgemma');
 const req = {
  method:'POST', headers:{'content-type':'application/json'},
  body:{consent:true, modality:'X-ray', request:'Synthetic image', frames:[{time:0,image:'data:image/jpeg;base64,/9j/4AAQ'}]}
 };
 const run = () => handleReview(req,{hosted:true,env,send:(status,body)=>({status,body})});
 const mock = t.mock.method(globalThis,'fetch',async (url,options)=>{
  assert.equal(url,'https://api.anthropic.com/v1/messages');
  assert.equal(options.headers['x-api-key'],'mock-api-key');
  const data = JSON.parse(options.body);
  assert.equal(data.messages[0].content[2].source.data,'/9j/4AAQ');
  assert.equal(data.output_config.format.type,'json_schema');
  return Response.json({stop_reason:'end_turn', content:[{type:'text', text:JSON.stringify({
   findings:'Synthetic observation', impression:'Teaching example', limitations:'One frame',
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
 assert.equal(body.provider,'claude');
 assert.equal(body.report.impression,'Teaching example');
 assert.equal(body.annotations.length,1);
 assert.equal(mock.mock.callCount(),1);
});
