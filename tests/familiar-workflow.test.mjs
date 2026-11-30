import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {renderCompatibleRelease} from '../scripts/build-compatible-release.mjs';
const release=await renderCompatibleRelease();
const html=(variant,page)=>release.files.get(release.metadata.prefix+variant+'/'+page).toString();

test('active forms never mount or submit planned suggestions, including the request editor',()=>{
  for(const variant of ['legacy','office'])for(const page of ['requests.html','index.html','history.html']){
    assert.doesNotMatch(html(variant,page),/WC_REQUEST_PLAN|WC_PLAN_EDITOR|requestPlanEditor|workRequestPlan|plan-editor\.mjs|request-plan\.mjs|planned_operations|planned_materials/);
  }
});

test('successive verified office accounts land in their own starting screens',async()=>{
  const source=await readFile(new URL('../login.js',import.meta.url),'utf8');
  const removed=[],location={};
  const ctx={location,sessionStorage:{removeItem:key=>removed.push(key)},selectedRole:'admin'};
  vm.runInNewContext(source.slice(source.indexOf('function destination('),source.indexOf('async function selectRole(')),ctx);
  for(const [role,target] of [['manager','history.html#requests'],['coordinator','requests.html'],['admin','dashboard.html'],['manager','history.html#requests'],['mechanic','tablet.html']]){
    ctx.destination({role});assert.equal(location.href,target);
  }
  assert.equal(removed.length,15);
  assert.equal((html('legacy','login.html').match(/case 'manager': window.location.href = 'history.html#requests';/g)||[]).length,2);
  assert.match(html('office','requests.html'),/href="history.html#requests"[^>]*><span[^>]*>📋<\/span>Заявки/);
});

test('Requests deep link selects the actual Requests tab while the usual review still opens cards',()=>{
  const source=html('office','history.html');
  const show=source.slice(source.indexOf('function showApp()'),source.indexOf('function isCoordinator()'));
  const switchCode=source.slice(source.indexOf('function switchTab('),source.indexOf('async function loadServiceRequests()'));
  for(const hash of ['#requests','', '#unknown']){
    const elements=new Map(),tabs=['workCards','requests','machines','materials'].map(name=>({name,active:name==='workCards',classList:{remove(){this.owner.active=false;},add(){this.owner.active=true;}}}));
    tabs.forEach(t=>t.classList.owner=t);
    const element=id=>{if(!elements.has(id))elements.set(id,{style:{},classList:{toggle(){}}});return elements.get(id);};
    const ctx={location:{hash},document:{getElementById:element,querySelectorAll:()=>tabs,querySelector:selector=>tabs.find(t=>selector.includes('"'+t.name+'"'))},canSeeMachines:()=>false,canSeeMaterials:()=>false,updateNav(){},loadMechanics(){},loadAllNomenclatures(){},setDefaultDates(){},loadCards(){},loadServiceRequests(){}};
    vm.runInNewContext(show+'\n'+switchCode,ctx);ctx.showApp();
    assert.equal(tabs.find(t=>t.active).name,hash==='#requests'?'requests':'workCards');
    if(hash==='#requests'){assert.equal(element('tabRequests').style.display,'block');assert.equal(element('tabWorkCards').style.display,'none');}
  }
});

test('office card retries use the frozen payload from before suggestions were removed',async()=>{
  const source=html('office','index.html');
  const submit=source.slice(source.indexOf('async function submitForm()'),source.indexOf('function showStatus(msg, type)'));
  const old={action:'submit_work_card',submissionId:'same-key',card:{request_id:'request-id',notes:'Потвърдени дейности от предишния опит'},materials:[{category:'oil',item_type:'Масло',quantity:10,unit:'литри'}]};
  const sent=[];let cleared=0;
  const ctx={navigator:{onLine:true},WC_DRAFTS:{pendingSubmission:()=>old,clear:()=>cleared++},WC_AUTH:{call:async payload=>sent.push(payload)},document:{getElementById:()=>({value:'2'}),querySelectorAll:()=>[]},getActivities:()=>[],hasTO:()=>false,hasRepair:()=>false,hasMaterials:false,getCheckedValues:()=>[],confirm:()=>true,showStatus(){},resetForm(){},sessionStorage:{getItem(){},removeItem(){}},setTimeout(){},window:{},console};
  vm.runInNewContext(submit,ctx);await ctx.submitForm();
  assert.equal(sent.length,1);assert.equal(sent[0],old);assert.equal(cleared,1);
});

test('manual material quantities remain checked without adding or changing any proposed work',async()=>{
  const ctx={window:{}};
  vm.runInNewContext(await readFile(new URL('../manual-card.js',import.meta.url),'utf8'),ctx);
  const prepare=ctx.window.WC_MANUAL_CARD.prepare,card={notes:'Ръчно въведено'},item={item_type:'Филтър',unit:'брой',quantity:1};
  for(const quantity of [0,-1,NaN,Infinity,1.5])assert.throws(()=>prepare(card,[{...item,quantity}]),/количеството/);
  const materials=[{...item,unit:'литри',quantity:1.5}];
  const result=prepare(card,materials);assert.equal(result.card,card);assert.equal(result.materials,materials);
});
