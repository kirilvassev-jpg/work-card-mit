import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {buildReport, summarizeSnapshot, monthBounds, currentMonth, previousMonth, quickXorHash} from '../supabase/functions/monthly-work-report/report.mjs';
import {workbookModel,reportSheets} from '../supabase/functions/monthly-work-report/workbook-model.mjs';
import {createMonthlyReportHandler} from '../supabase/functions/monthly-work-report/handler.mjs';
test('SharePoint upload checksums match independently derived Microsoft QuickXorHash vectors',()=>{
  const vectors=[[0,'AAAAAAAAAAAAAAAAAAAAAAAAAAA='],[1,'AAAAAAAAAAAAAAAAAQAAAAAAAAA='],[3,'YRDDGAAAAAAAAAAAAwAAAAAAAAA='],[160,'/+EGLlnQi0dVs5OErXWhEnz5wg4='],[601,'z0rVUrhMclftJj1osKWH0yosV44='],[65537,'QXB5kWN93cxdszFl0cj0AHeT63Q=']];
  // The byte-at-a-time implementation is checked against a 160-bit integer reference.
  for(const [length,expected]of vectors){const bytes=length===3?new TextEncoder().encode('abc'):Uint8Array.from({length},(_,i)=>i%251);assert.equal(quickXorHash(bytes),expected);}
  assert.notEqual(quickXorHash(new Uint8Array()),quickXorHash(new Uint8Array(1)));
  const a=new TextEncoder().encode('monthly work cards'),b=a.slice();b[4]^=1;assert.notEqual(quickXorHash(a),quickXorHash(b));
});
function fixture() {
  const cards=[
    {id:randomUUID(),work_date:'2026-11-01',mechanic:['Механик 1','Механик 2'],vehicle:'Багер',reg_number:'КА-1',client:'Клиент',activity_type:'ТО / ППП, РЕМОНТ',work_hours:3,repair_description:'Смяна; проверка\nСъс "кавички"',km_traveled:0},
    {id:randomUUID(),work_date:'2026-11-30',mechanic:['Механик 1'],vehicle:'Багер',reg_number:' ка-1 ',client:'Клиент',activity_type:'РЕМОНТ',work_hours:1.5}
  ];
  const materials=[{id:randomUUID(),work_card_id:cards[0].id,category:'oil',item_type:'Масло',quantity:1.5,unit:'литри'},{id:randomUUID(),work_card_id:cards[1].id,category:'oil',item_type:'Масло',quantity:2,unit:'литри'},{id:randomUUID(),work_card_id:cards[1].id,category:'other',item_type:'Масло',quantity:1,unit:'брой'}];
  return {schema_version:1,source:'work-card-mit:work_cards',period:'2026-11',start:'2026-11-01',end_exclusive:'2026-12-01',generated_at:'2026-12-01T05:30:00Z',controls:{cards_count:2,materials_count:3,work_hours:4.5},cards,materials};
}
function xlsxParts(base64){
  const zip=Buffer.from(base64,'base64'),parts=new Map();let offset=0;
  while(zip.readUInt32LE(offset)===0x04034b50){
    assert.equal(zip.readUInt16LE(offset+8),0);
    const size=zip.readUInt32LE(offset+18),names=zip.readUInt16LE(offset+26),extra=zip.readUInt16LE(offset+28),name=zip.subarray(offset+30,offset+30+names).toString('utf8'),start=offset+30+names+extra;
    parts.set(name,zip.subarray(start,start+size).toString('utf8'));offset=start+size;
  }
  return parts;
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
test('Excel stores user text literally and escapes XML without enabling formulas or links',async()=>{
  const s=fixture();s.cards[0].client='=HYPERLINK("bad") & <test>';
  const p=xlsxParts((await buildReport(s)).archive.content_base64).get('xl/worksheets/sheet6.xml');
  assert.match(p,/<c r="F7"[^>]*t="inlineStr"><is><t[^>]*>=HYPERLINK\(&quot;bad&quot;\) &amp; &lt;test&gt;/);
  assert.doesNotMatch(p,/<f>[^<]*HYPERLINK/);
});
test('one genuine XLSX contains all nine sheets, source IDs, typed values and verified bytes',async()=>{
  const s=fixture(),report=await buildReport(s);assert.equal(report.complete,true);assert.equal(report.schema_version,2);assert.equal(report.files,undefined);assert.equal(report.manifest,undefined);
  const parts=xlsxParts(report.archive.content_base64),book=parts.get('xl/workbook.xml');
  assert.deepEqual(report.worksheets,reportSheets);
  for(const name of reportSheets)assert.ok(book.includes('name="'+name+'"'));
  for(const c of s.cards)assert.ok(parts.get('xl/worksheets/sheet6.xml').includes(c.id));
  for(const m of s.materials)assert.ok(parts.get('xl/worksheets/sheet7.xml').includes(m.id));
  assert.match(parts.get('xl/worksheets/sheet6.xml'),/<c r="H7"[^>]*><v>3<\/v>/);
  assert.match(parts.get('xl/worksheets/sheet9.xml'),/<c r="E8"[^>]*><f>D8-C8<\/f><v>0<\/v>/);
  const zip=Buffer.from(report.archive.content_base64,'base64');
  assert.equal(zip.length,report.archive.bytes);assert.equal(createHash('sha256').update(zip).digest('hex'),report.archive.sha256);
  assert.equal(quickXorHash(zip),report.archive.quick_xor_hash);
  assert.equal(report.archive.content_type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const next=await buildReport({...s,generated_at:'2026-12-02T05:30:00Z'});assert.equal(next.archive.name,report.archive.name);
});
test('workbook mappings keep duplicate material positions and more than a thousand cards complete',()=>{
  const s=fixture();s.materials.push({...s.materials[0],id:randomUUID(),quantity:0.5});s.controls.materials_count++;
  const model=workbookModel(s,summarizeSnapshot(s));
  const allocations=model.sheets.find(x=>x.name==='Разпределение');
  assert.equal(allocations.cells.filter(c=>c.c===7&&c.r>=7).reduce((n,c)=>n+c.v,0),4.5);
  const materialSummary=model.sheets.find(x=>x.name==='Материали');
  assert.ok(materialSummary.cells.some(c=>c.c===4&&c.r>=7&&c.v===4));
  const detail=model.sheets.find(x=>x.name==='Вложени материали');
  assert.equal(detail.cells.find(c=>c.c===9&&c.r===10).v,0);
  s.cards=Array.from({length:1005},()=>({...s.cards[0],id:randomUUID(),mechanic:['Механик 1'],work_hours:1}));s.materials=[];s.controls={cards_count:1005,materials_count:0,work_hours:1005};
  const large=workbookModel(s,summarizeSnapshot(s));
  const cards=large.sheets.find(x=>x.name==='Работни карти');assert.equal(cards.cells.filter(c=>c.c===22&&c.r>=7).length,1005);
  assert.match(large.sheets[0].cells.find(c=>c.c===3&&c.r===7).f,/V7:V1011/);
});
test('a genuinely empty month has explicit zero controls and a readable report',async()=>{
  const s=fixture();s.cards=[];s.materials=[];s.controls={cards_count:0,materials_count:0,work_hours:0};
  const report=await buildReport(s);assert.equal(report.summary.cardsCount,0);assert.match(xlsxParts(report.archive.content_base64).get('xl/worksheets/sheet1.xml'),/Няма работни карти за избрания месец/);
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
  assert.equal(d.parameters.ArchiveSite.defaultValue,'https://raicommerce.sharepoint.com');
  assert.equal(d.parameters.ArchiveFolder.defaultValue,'/Shared Documents/Ар Си Техник - Месечни отчети');
  assert.equal(d.triggers.Recurrence.runtimeConfiguration.concurrency.runs,1);assert.equal(d.triggers.Recurrence.recurrence.timeZone,'FLE Standard Time');
  assert.ok(d.actions.Report_HTTP.inputs.uri.endsWith('/monthly-work-report'));
  assert.deepEqual(d.actions.Report_HTTP.runtimeConfiguration.secureData.properties,['inputs','outputs']);
  const branch=d.actions.Report_is_complete;
  assert.match(branch.expression,/work-card-mit:work_cards/);assert.match(branch.expression,/ArchiveFolder/);
  assert.equal(branch.actions.Find_archive.inputs.host.operationId,'GetFileMetadataByPath');
  const exists=branch.actions.Archive_exists;
  assert.equal(exists.actions.Already_archived.inputs.status,'already_archived');
  const missing=exists.else.actions.Confirmed_not_found;
  assert.equal(missing.expression,"@equals(outputs('Find_archive')?['statusCode'],404)");
  assert.match(missing.actions.Create_archive.inputs.parameters.body,/base64ToBinary/);
  assert.equal(missing.actions.Read_upload_properties.inputs.host.operationId,'HttpRequest');
  assert.equal(missing.actions.Read_upload_properties.inputs.parameters['parameters/method'],'GET');
  assert.match(missing.actions.Read_upload_properties.inputs.parameters['parameters/uri'],/GetFileByServerRelativePath.*Properties/);
  assert.deepEqual(missing.actions.Read_upload_properties.runAfter,{Read_archive:['Succeeded']});
  assert.deepEqual(missing.actions.Archive_matches.runAfter,{Read_upload_properties:['Succeeded']});
  assert.match(missing.actions.Archive_matches.expression,/vti_writevalidationtoken/);
  assert.match(missing.actions.Archive_matches.expression,/not\(empty.*quick_xor_hash/);
  assert.doesNotMatch(missing.actions.Archive_matches.expression,/Read_archive.*\$content/);
  assert.equal(missing.actions.Archive_matches.else.actions.Archive_verification_failed.inputs.runStatus,'Failed');
  assert.equal(missing.else.actions.Lookup_failed.inputs.runStatus,'Failed');
  assert.match(branch.expression,/schema_version'\],2/);
  assert.doesNotMatch(JSON.stringify(flow),/GetItems|SendEmail|shared_office365/);
});
