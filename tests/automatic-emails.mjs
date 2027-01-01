import assert from 'node:assert/strict';
import fs from 'node:fs';
const KEY='4d5969f4-a03f-4ee8-8c74-86f3f7352e60';
const ORIGIN='https://levelupfund.us';
const PNG='data:image/png;base64,'+Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).toString('base64');
const forms=[
  {dir:'submit-application',insert:'insertApplication',template:'application-received',kind:'application',
   body:{submissionKey:KEY,captchaToken:'t',name:'Private Name',email:'Student@Example.com',exam:'Private Exam',careerImpact:'Private answer',practiceScore:90,practiceScoreScreenshot:PNG,financialNeedConfirmed:true}},
  {dir:'submit-support-request',insert:'insertSupportRequest',template:'support-received',kind:'support request',
   body:{submissionKey:KEY,captchaToken:'t',name:'Private Name',email:'Student@Example.com',category:'Eligibility',subject:'Private subject',message:'Private message text',privacyAcknowledged:true,contactEligibilityConfirmed:true}},
];
const env={SUPABASE_URL:'https://project.supabase.co',SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_server'}),TURNSTILE_SECRET_KEY:'s',RATE_LIMIT_SECRET:'rate-limit-secret-at-least-32-bytes-long'};
const errors=[];const realError=console.error;console.error=(m)=>errors.push(String(m));
for(const form of forms){
  const source=fs.readFileSync(`supabase/functions/${form.dir}/index.ts`,'utf8');
  const mod=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const run=async({secrets={},reply=()=>new Response('{}'),overrides={},body=form.body}={})=>{
    const sent=[];let pending=Promise.resolve();
    const response=await mod.createHandler({getEnv:(n)=>({...env,...secrets})[n]||'',verifyTurnstile:async()=>true,takeRateLimitSlot:async()=>true,[form.insert]:async()=>{},
      fetchImpl:async(url,init)=>{sent.push({url,init,json:JSON.parse(init.body)});return reply(sent.length);},runInBackground:(task)=>{pending=task;},...overrides})(
      new Request('https://example.test',{method:'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json','X-Forwarded-For':'203.0.113.42'},body:JSON.stringify(body)}));
    await pending;return{response,sent};
  };
  const on={RESEND_API_KEY:'re_test'};
  let r=await run();assert.equal(r.response.status,200);assert.equal(r.sent.length,0,'no key means no email');
  r=await run({secrets:on});assert.equal(r.response.status,200);assert.equal(r.sent.length,2);
  const [receipt,alert]=r.sent;
  assert.deepEqual(receipt.json.to,['student@example.com']);assert.deepEqual(receipt.json.template,{id:form.template});
  assert.equal(receipt.init.headers['Idempotency-Key'],`${form.template}/${KEY}`);
  assert.deepEqual(alert.json.to,['hello@contact.levelupfund.us']);assert.deepEqual(alert.json.template,{id:'team-alert',variables:{KIND:form.kind}});
  assert.notEqual(alert.init.headers['Idempotency-Key'],receipt.init.headers['Idempotency-Key']);
  for(const {init} of r.sent)assert.doesNotMatch(init.body,/Private/,'visitor text never enters an email');
  assert.doesNotMatch(alert.init.body,/student@example/);
  r=await run({secrets:{...on,TEAM_ALERT_EMAIL:'team@example.com'}});assert.deepEqual(r.sent[1].json.to,['team@example.com']);
  r=await run({secrets:on,body:{...form.body,honeypot:'bot'}});assert.equal(r.sent.length,0);
  r=await run({secrets:on,overrides:{verifyTurnstile:async()=>false}});assert.equal(r.response.status,400);assert.equal(r.sent.length,0);
  r=await run({secrets:on,overrides:{[form.insert]:async()=>{throw new Error('db');}}});assert.equal(r.response.status,503);assert.equal(r.sent.length,0);
  r=await run({secrets:on,reply:()=>new Response('{}',{status:422})});assert.equal(r.response.status,200);assert.equal(r.sent.length,2,'other 4xx errors are not retried');
  const waits=[];const calls=[];
  await mod.sendNotifications({email:'a@example.com',submissionKey:KEY,getEnv:(n)=>on[n]||'',wait:async(ms)=>waits.push(ms),fetchImpl:async(_u,init)=>{calls.push(init);if(calls.length===1)throw new Error('network');return new Response('{}',{status:calls.length===2?500:200});}});
  assert.equal(calls.length,4);assert.deepEqual(waits,[1000,2000]);assert.equal(calls[0].headers['Idempotency-Key'],calls[2].headers['Idempotency-Key']);
}
console.error=realError;
assert.ok(errors.length>0);for(const line of errors)assert.doesNotMatch(line,/@|Private|re_test/);
console.log('Automatic email tests passed.');
