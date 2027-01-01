const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const bootstrap = html.match(/<!-- Explain startup problems even when the admin module cannot load\. -->\s*<script>([\s\S]*?)<\/script>/)[1];
const adminModule = html.match(/<script type="module">\s*import \{ createClient \}([\s\S]*?)<\/script>/)[1].replace(/^.*?;\s*/,'').replace(/^\s*import .*;\s*$/gm,'');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);

class Element {
  constructor(id) {
    this.id=id; this.dataset={}; this.hidden=false; this.textContent=''; this.value=''; this.listeners={}; this.style={};
    this.validity={valid:true}; this.classList={add(){},remove(){},toggle(){}}; this.files=[]; this.children=[];
  }
  addEventListener(type, fn){ (this.listeners[type] ||= []).push(fn); }
  async dispatch(type, event={}) { event.preventDefault ||= ()=>{}; event.currentTarget=this; for (const cb of this.listeners[type] || []) await cb(event); }
  focus() { this.focused=true; } reset() {} showModal() { this.open=true; } close() { this.open=false; }
  querySelectorAll() { return []; } querySelector() { return this.submitButton ||= {disabled:false}; }
  replaceChildren(...children) { this.children=children; } append(...children) { this.children.push(...children); }
  setAttribute() {} removeAttribute() {} scrollBy() {} setSelectionRange(a,b) { this.selection=[a,b]; }
}
function setup(protocol='http:', allowed=true, challenge={ok:true}, initialTeam=[]) {
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)]));
  const document={getElementById:id=>elements[id] || null,createElement:tag=>new Element(tag),body:{style:{}},hidden:false};
  let signedIn, resets=0, confirmMessage='';
  const team=[...initialTeam], sentEmails=[]; let emailFailure=null;
  const backend={
    async signIn(email,password,token){ signedIn={email,password,token}; if (!allowed) throw Error('denied'); },
    async signOut(){}, async listApplications(){return []}, async listSupportRequests(){return [{id:'req-1',name:'Student',email:'student@example.com',subject:'Help',message:'Question',category:'Other',status:'Open'}]}, async listTeam(){return team}, async listSponsors(){return []},
    async deleteTeamMember(id){ const index=team.findIndex(member=>member.id===id); if(index!==-1) team.splice(index,1); }
  };
  const ctx={document,window:{location:{protocol,href:'http://localhost:5500/index.html'},matchMedia:()=>({matches:false}),confirm(message){confirmMessage=message;return true}},
    createClient:()=>({auth:{}}),createSharedAdmin:()=>backend,createAdminEmailApi:()=>async message=>{ sentEmails.push(message); if(emailFailure) throw emailFailure; },adminEmailErrorMessage:e=>'Problem: '+e.code,REPLY_PLACEHOLDER:'[Write your response here]',createSupportReplyDraft:r=>({to:r.email,subject:'Re: '+r.subject,body:'Hi [Write your response here]'}),createGmailComposeLink:()=>'g',createMailtoLink:()=>'m',crypto:require('node:crypto').webcrypto,SUPABASE_URL:'x',SUPABASE_PUBLISHABLE_KEY:'x',TURNSTILE_SITE_KEY:'',createAuthCaptcha:()=>({prepare(){},consume(){return challenge},reset(){resets++}}),
    setInterval(){},clearTimeout(){},setTimeout(){},Date,Number,URL,console,Intl};
  vm.runInNewContext(bootstrap,ctx);
  return {elements,ctx,sentEmails,failEmail:e=>{emailFailure=e},getSignedIn:()=>signedIn,getResets:()=>resets,getTeam:()=>team,getConfirmMessage:()=>confirmMessage};
}
(async()=>{
  let s=setup('file:');
  await s.elements['open-admin'].dispatch('click');
  assert.equal(s.elements['admin-load-status'].hidden,false);
  assert.match(s.elements['admin-load-status'].textContent,/local server.*Live Server/);
  assert(!s.elements['admin-login-dialog'].open);
  s=setup('http:');
  await s.elements['open-admin'].dispatch('click');
  assert.match(s.elements['admin-load-status'].textContent,/connection.*refresh/);
  vm.runInNewContext(adminModule,s.ctx);
  assert.equal(s.elements['open-admin'].dataset.adminReady,'true');
  assert.equal(s.elements['admin-load-status'].hidden,true);
  await s.elements['open-admin'].dispatch('click');
  assert(s.elements['admin-login-dialog'].open);
  assert(s.elements['admin-email'].focused);
  s.elements['admin-email'].value=' admin@example.com ';
  s.elements['admin-password'].value='test-password';
  await s.elements['admin-login-form'].dispatch('submit');
  assert.equal(s.getSignedIn().email,'admin@example.com');
  assert(s.elements['admin-dashboard'].open);
  assert.equal(s.elements['admin-login-dialog'].open,false);
  s=setup('http:',false);
  vm.runInNewContext(adminModule,s.ctx);
  await s.elements['open-admin'].dispatch('click');
  s.elements['admin-email'].value='not-admin@example.com'; s.elements['admin-password'].value='test-password';
  await s.elements['admin-login-form'].dispatch('submit');
  assert(!s.elements['admin-dashboard'].open);
  assert.match(s.elements['login-error'].textContent,/Unable to sign in/);
  s=setup('http:',true,{ok:false});
  vm.runInNewContext(adminModule,s.ctx);
  await s.elements['open-admin'].dispatch('click');
  await s.elements['admin-login-form'].dispatch('submit');
  assert.equal(s.getSignedIn(),undefined);
  s=setup('http:',true,{ok:true,token:'challenge-token'});
  vm.runInNewContext(adminModule,s.ctx);
  await s.elements['open-admin'].dispatch('click');
  s.elements['admin-email'].value='admin@example.com';
  await s.elements['admin-login-form'].dispatch('submit');
  assert.equal(s.getSignedIn().token,'challenge-token');
  assert.equal(s.getResets(),1);
  const member={id:'member-1',name:'Sample Member',role:'Director',bio:'Sample bio',image:''};
  s=setup('http:',true,{ok:true,token:'challenge-token'},[member]);
  vm.runInNewContext(adminModule,s.ctx);
  await s.elements['open-admin'].dispatch('click');
  s.elements['admin-email'].value='admin@example.com';
  await s.elements['admin-login-form'].dispatch('submit');
  const teamRow=s.elements['team-admin-list'].children[0];
  const removeButton=teamRow.children[1].children[1];
  assert.equal(removeButton.textContent,'Remove team member');
  await removeButton.dispatch('click');
  assert.match(s.getConfirmMessage(),/Remove Sample Member.*cannot be undone/i);
  assert.equal(s.getTeam().length,0);
  assert.match(s.elements['team-status'].textContent,/Sample Member was removed/);
  // Replying from the dashboard: placeholder guard, failure, retry and success.
  const findButton=(node,label)=>node.textContent===label?node:node.children.map(c=>findButton(c,label)).find(Boolean);
  s.elements['support-status-filter'].value='All';await s.elements['support-status-filter'].dispatch('change');await new Promise(r=>setImmediate(r));
  const open=findButton(s.elements['support-request-list'],'Prepare reply');
  const send=s.elements['send-email-draft'],message=s.elements['email-draft-body'],note=s.elements['email-draft-status'];
  await open.dispatch('click');
  await send.dispatch('click');
  assert.equal(s.sentEmails.length,0);assert.match(note.textContent,/Write your message first/);assert.deepEqual([...message.selection],[3,29]);
  message.value='Hi, here is the answer.';await message.dispatch('input');
  s.failEmail({code:'send_unconfirmed'});await send.dispatch('click');
  assert.equal(note.textContent,'Problem: send_unconfirmed');assert.equal(send.disabled,false);assert.equal(message.value,'Hi, here is the answer.');
  s.failEmail(null);await send.dispatch('click');
  assert.match(note.textContent,/^Sent to student@example\.com/);assert.equal(send.disabled,true);
  assert.equal(s.sentEmails[0].messageId,s.sentEmails[1].messageId,'a retry keeps its ID');
  assert.equal(s.sentEmails[1].recordId,'req-1');assert.equal(s.sentEmails[1].kind,'support');
  await send.dispatch('click');assert.equal(s.sentEmails.length,2,'a sent message cannot be sent again');
  await open.dispatch('click');assert.equal(send.disabled,false);
  s=setup('http:');
  delete s.elements['sponsor-track'];
  assert.throws(()=>vm.runInNewContext(adminModule,s.ctx));
  await s.elements['open-admin'].dispatch('click');
  assert(!s.elements['admin-login-dialog'].open);
  assert.match(s.elements['admin-load-status'].textContent,/has not loaded/);
  console.log('Admin startup checks passed: file/network guidance, successful and rejected login, challenge enforcement, and partial initialization failure.');
})().catch(e=>{console.error(e);process.exit(1)});
