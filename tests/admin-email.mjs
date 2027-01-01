import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adminEmailErrorMessage, createAdminEmailApi } from '../src/admin-email-api.js';
import { REPLY_PLACEHOLDER } from '../src/email-draft.js';
const source=fs.readFileSync('supabase/functions/send-admin-email/index.ts','utf8');
const mod=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const ID='4d5969f4-a03f-4ee8-8c74-86f3f7352e60',MSG='5d5969f4-a03f-4ee8-8c74-86f3f7352e61',ORIGIN='https://levelupfund.us',JWT='Bearer aaa.bbb.ccc';
const good={kind:'support',recordId:ID,messageId:MSG,subject:'Re: Private\r\nBcc: x@example.com',body:'Private reply'};
const errors=[];const realError=console.error;console.error=(m)=>errors.push(String(m));
const run=async({body=good,headers={},method='POST',admin=()=>Response.json(true),rows=()=>Response.json([{email:'student@example.com'}]),resend=()=>Response.json({}),env={}}={})=>{
  const calls=[],sent=[];
  const h={Origin:ORIGIN,'Content-Type':'application/json',apikey:'pub',Authorization:JWT,...headers};
  for(const k of Object.keys(h))if(h[k]===null)delete h[k];
  const response=await mod.createHandler({wait:async()=>{},getEnv:n=>({SUPABASE_URL:'https://p.supabase.co',RESEND_API_KEY:'re_test',...env})[n]||'',
    fetchImpl:async(url,init)=>{calls.push({url,init});if(url.includes('resend')){sent.push(init);return resend(sent.length);}return url.includes('rpc')?admin():rows();}})(
    new Request('https://f.test',{method,headers:h,...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
  return{status:response.status,json:method==='OPTIONS'?null:await response.json(),headers:response.headers,calls,sent};
};
let r=await run();
assert.equal(r.status,200);assert.equal(r.sent.length,1);
const mail=JSON.parse(r.sent[0].body);
assert.deepEqual(mail,{from:'The LevelUp Fund <hello@contact.levelupfund.us>',to:['student@example.com'],reply_to:'hello@contact.levelupfund.us',subject:'Re: Private Bcc: x@example.com',text:'Private reply'});
assert.equal(r.sent[0].headers['Idempotency-Key'],`admin-email/${MSG}`);
for(const c of r.calls.slice(0,2)){assert.equal(c.init.headers.Authorization,JWT,'database calls use the caller token');assert.ok(c.url.startsWith('https://p.supabase.co/rest/v1/'));}
assert.match(r.calls[1].url,new RegExp(`levelup_support_requests\\?id=eq\\.${ID}&select=email$`));
r=await run({body:{...good,kind:'application'}});assert.match(r.calls[1].url,/levelup_applications\?/);
r=await run({body:{...good,to:'victim@example.com',email:'victim@example.com'}});assert.deepEqual(JSON.parse(r.sent[0].body).to,['student@example.com'],'the browser cannot choose the recipient');
// Nobody except a signed-in admin can send.
const blocked=[
  [{headers:{Authorization:null}},401],[{headers:{Authorization:'Bearer pub'}},401],[{headers:{apikey:null}},401],
  [{admin:()=>new Response('{}',{status:401})},401],[{admin:()=>Response.json(false)},403],[{admin:()=>Response.json('true')},403],
  [{admin:()=>new Response('{}',{status:500})},503],[{admin:()=>{throw new Error('net');}},503],
  [{headers:{Origin:'https://evil.test'}},403],[{method:'GET'},405],[{headers:{'Content-Type':'text/plain'}},415],
  [{env:{RESEND_API_KEY:''}},503],[{rows:()=>Response.json([])},404],[{rows:()=>new Response('{}',{status:500})},503],
  [{rows:()=>Response.json([{email:'a@b.co,c@d.co'}])},422],[{body:'nope'},400],[{body:'x'.repeat(70000)},413],
  ...[{kind:'team'},{kind:'__proto__'},{recordId:'1&or=x'},{messageId:''},{subject:' '},{subject:'x'.repeat(201)},{body:' '},{body:'x'.repeat(10001)},{body:`Hi ${REPLY_PLACEHOLDER}`}].map(o=>[{body:{...good,...o}},400]),
];
for(const [options,status] of blocked){r=await run(options);assert.equal(r.status,status,JSON.stringify(options).slice(0,120));assert.equal(r.sent.length,0);}
r=await run({method:'OPTIONS'});assert.equal(r.status,204);assert.match(r.headers.get('Access-Control-Allow-Headers'),/authorization/);
// Sending problems are reported honestly.
r=await run({resend:n=>new Response('{}',{status:n===1?500:200})});assert.equal(r.status,200);assert.equal(r.sent[0].headers['Idempotency-Key'],r.sent[1].headers['Idempotency-Key']);
r=await run({resend:()=>new Response('{}',{status:422})});assert.equal(r.json.error,'send_failed');assert.equal(r.sent.length,1);
r=await run({resend:()=>{throw new Error('net');}});assert.equal(r.json.error,'send_unconfirmed');assert.equal(r.sent.length,2);
console.error=realError;
assert.ok(errors.length);for(const line of errors)assert.doesNotMatch(line,/@|Private|re_test/);
// Browser side.
const api=(reply,token='t.t.t')=>{const seen=[];return{seen,send:createAdminEmailApi({supabaseUrl:'https://p.supabase.co/',publishableKey:'pub',getAccessToken:async()=>token,fetchImpl:async(u,i)=>{seen.push({u,i});return reply();}})};};
let a=api(()=>Response.json({ok:true}));await a.send(good);assert.equal(a.seen[0].u,'https://p.supabase.co/functions/v1/send-admin-email');assert.equal(a.seen[0].i.headers.Authorization,'Bearer t.t.t');
a=api(()=>Response.json({ok:true}),'');await assert.rejects(a.send(good),{code:'sign_in_required'});assert.equal(a.seen.length,0);
await assert.rejects(api(()=>{throw new Error('net');}).send(good),{code:'send_unconfirmed'});
await assert.rejects(api(()=>Response.json({ok:false,error:'send_failed'},{status:502})).send(good),{code:'send_failed'});
assert.match(adminEmailErrorMessage({code:'send_unconfirmed'}),/not be delivered twice/);assert.match(adminEmailErrorMessage(null),/^Not sent/);
console.log('Admin email tests passed.');
