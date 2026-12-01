import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {buildReport, summarizeSnapshot, monthBounds, currentMonth, previousMonth, csv} from '../supabase/functions/monthly-work-report/report.mjs';
import {createMonthlyReportHandler} from '../supabase/functions/monthly-work-report/handler.mjs';
function fixture() {
  const cards=[
    {id:randomUUID(),work_date:'2026-11-01',mechanic:['Механик 1','Механик 2'],vehicle:'Багер',reg_number:'КА-1',client:'Клиент',activity_type:'ТО / ППП, РЕМОНТ',work_hours:3,repair_description:'Смяна; проверка\nСъс "кавички"',km_traveled:0},
    {id:randomUUID(),work_date:'2026-11-30',mechanic:['Механик 1'],vehicle:'Багер',reg_number:' ка-1 ',client:'Клиент',activity_type:'РЕМОНТ',work_hours:1.5}
  ];
  const materials=[{id:randomUUID(),work_card_id:cards[0].id,category:'oil',item_type:'Масло',quantity:1.5,unit:'литри'},{id:randomUUID(),work_card_id:cards[1].id,category:'oil',item_type:'Масло',quantity:2,unit:'литри'},{id:randomUUID(),work_card_id:cards[1].id,category:'other',item_type:'Масло',quantity:1,unit:'брой'}];
  return {schema_version:1,source:'work-card-mit:work_cards',period:'2026-11',start:'2026-11-01',end_exclusive:'2026-12-01',generated_at:'2026-12-01T05:30:00Z',controls:{cards_count:2,materials_count:3,work_hours:4.5},cards,materials};
}
test('calendar periods use Sofia and include December/January and leap years',()=>{
  assert.deepEqual(monthBounds('2026-12'),{start:'2026-12-01',end:'2027-01-01'});
  assert.deepEqual(monthBounds('2028-02'),{start:'2028-02-01',end:'2028-03-01'});
  assert.equal(currentMonth(new Date('2026-11-30T22:30:00Z')),'2026-12');
  assert.equal(previousMonth(new Date('2026-12-31T22:30:00Z')),'2026-12');
  for(const month of ['2026-00','2026-13','2026-1','2026-11-01',null])assert.throws(()=>monthBounds(month));
});
test('monthly hours count each card once, shared mechanics split hours and materials keep units separate',()=>{
  const s=summarizeSnapshot(fixture());
  assert.equal(s.cardsCount,2);assert.equal(s.vehiclesCount,1);assert.equal(s.hours,4.5);
  assert.deepEqual(s.mechanics,[['Механик 1',2,3],['Механик 2',1,1.5]]);
  assert.equal(s.activities.reduce((total,row)=>total+row[2],0),4.5);
  assert.equal(s.materials.length,2);assert.ok(s.materials.some(row=>row[2]===3.5&&row[3]==='литри'));
});
test('incomplete, duplicated, foreign-period or unrelated source data cannot produce a successful archive',()=>{
  for(const change of [s=>s.cards.pop(),s=>s.cards[1].id=s.cards[0].id,s=>s.cards[0].work_date='2026-10-31',s=>s.cards[1].work_date='2026-12-01',s=>s.materials[0].work_card_id=randomUUID(),s=>s.materials[1].id=s.materials[0].id,s=>s.controls.work_hours=999,s=>s.cards[0].work_hours=null,s=>s.source='logistics:requests']){
    const s=fixture();change(s);assert.throws(()=>summarizeSnapshot(s));
  }
});
test('zero-valued legacy data is included with explicit warnings and is never repaired or discarded',()=>{
  const s=fixture();s.cards[1].work_hours=0;s.materials[1].quantity=0;s.controls.work_hours=3;
  const before=JSON.stringify(s),summary=summarizeSnapshot(s);
  assert.equal(summary.cardsCount,2);assert.equal(summary.materialsCount,3);assert.equal(summary.warnings.length,2);assert.equal(JSON.stringify(s),before);
});
test('CSV preserves quoted text and neutralizes Excel formulas without changing numeric values',()=>{
  const result=csv(['Поле'],[['=HYPERLINK("bad")'],['  @SUM(1)'],[-1],['Текст; с "кавички"\nнов ред']]);
  assert.ok(result.startsWith('\uFEFF'));assert.match(result,/"'=HYPERLINK/);assert.match(result,/"'  @SUM/);assert.match(result,/\r\n"-1"\r\n/);assert.match(result,/Текст; с ""кавички""\nнов ред/);
});
test('all packaged files are UTF-8 and match independently verified SHA256, byte length and snapshot IDs',async()=>{
  const s=fixture(),report=await buildReport(s);assert.equal(report.complete,true);assert.equal(report.files.length,8);
  const manifest=JSON.parse(Buffer.from(report.manifest.content_base64,'base64').toString('utf8'));
  assert.deepEqual(manifest.card_ids,s.cards.map(c=>c.id).sort());assert.deepEqual(manifest.material_ids,s.materials.map(m=>m.id).sort());
  for(const file of [...report.files,report.manifest]){
    const bytes=Buffer.from(file.content_base64,'base64');assert.equal(bytes.length,file.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);
  }
  const dataFile=report.files.find(f=>f.name.startsWith('Данни_'));assert.deepEqual(JSON.parse(Buffer.from(dataFile.content_base64,'base64').toString('utf8')),s);
  const zip=Buffer.from(report.archive.content_base64,'base64');assert.equal(zip.readUInt32LE(0),0x04034b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);assert.equal(zip.readUInt16LE(zip.length-12),9);
  assert.equal(zip.length,report.archive.bytes);assert.equal(createHash('sha256').update(zip).digest('hex'),report.archive.sha256);
});
test('a genuinely empty month has explicit zero controls and a readable report',async()=>{
  const s=fixture();s.cards=[];s.materials=[];s.controls={cards_count:0,materials_count:0,work_hours:0};
  const report=await buildReport(s);assert.equal(report.summary.cardsCount,0);assert.match(Buffer.from(report.files.find(f=>f.name.startsWith('Обобщение_')).content_base64,'base64').toString(),/базата върна 0 работни карти/);
});
const config={supabaseUrl:'https://test.invalid',serviceKey:'test-service-secret',syncToken:'test-sync-secret'};
function request(body={},token=config.syncToken){return new Request('https://report.invalid',{method:'POST',headers:{'x-sync-token':token},body:JSON.stringify(body)});}
test('the reporting endpoint authenticates before reading and permits only closed-month snapshot reads',async()=>{
  const calls=[],handler=createMonthlyReportHandler(config,{now:()=>new Date('2026-12-01T05:30:00Z'),fetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(fixture()));}});
  for(const token of ['', 'wrong'])assert.equal((await handler(request({},token))).status,401);
  for(const body of [{month:'2026-12'},{month:'2027-01'},{month:'2026-13'},{month:'2026-11',path:'user_roles'},[]])assert.equal((await handler(request(body))).status,400);
  assert.equal(calls.length,0);
  const response=await handler(request());assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('access-control-allow-origin'),null);
  assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/rpc/work_card_monthly_snapshot'));assert.deepEqual(JSON.parse(calls[0].options.body),{p_month:'2026-11-01'});
  assert.ok(!(await response.text()).includes(config.serviceKey));
});
test('database failures and control mismatches cannot masquerade as empty successful months or leak details',async()=>{
  for(const response of [new Response('private internal failure',{status:500}),new Response(JSON.stringify({...fixture(),cards:[]})),new Response('not json')]){
    const handler=createMonthlyReportHandler(config,{now:()=>new Date('2026-12-01'),fetch:async()=>response});
    const result=await handler(request());assert.equal(result.status,502);assert.doesNotMatch(await result.text(),/private internal|test-service-secret/);
  }
});
test('the archive flow keeps credentials secure, requires destination configuration and verifies the uploaded bytes',async()=>{
  const flow=JSON.parse(await readFile(new URL('../automation/monthly-work-report.flow.json',import.meta.url),'utf8'));
  const d=flow.definition;
  assert.equal(d.parameters.SyncToken.type,'SecureString');assert.equal(d.parameters.SyncToken.defaultValue,undefined);
  assert.equal(d.parameters.ArchiveSite.defaultValue,'');assert.equal(d.parameters.ArchiveFolder.defaultValue,'');
  assert.equal(d.triggers.Recurrence.runtimeConfiguration.concurrency.runs,1);assert.equal(d.triggers.Recurrence.recurrence.timeZone,'FLE Standard Time');
  assert.ok(d.actions.Report_HTTP.inputs.uri.endsWith('/monthly-work-report'));
  assert.deepEqual(d.actions.Report_HTTP.runtimeConfiguration.secureData.properties,['inputs','outputs']);
  const branch=d.actions.Report_is_complete;
  assert.match(branch.expression,/work-card-mit:work_cards/);assert.match(branch.expression,/ArchiveFolder/);
  assert.match(branch.actions.Create_archive.inputs.parameters.body,/base64ToBinary/);
  assert.match(branch.actions.Archive_matches.expression,/Read_archive.*content/);
  assert.equal(branch.actions.Archive_matches.else.actions.Archive_verification_failed.inputs.runStatus,'Failed');
  assert.doesNotMatch(JSON.stringify(flow),/GetItems|SendEmail|shared_office365/);
});
