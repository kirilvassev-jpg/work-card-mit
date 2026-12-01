const str=v=>v==null?'':Array.isArray(v)?v.join(', '):String(v);
const col=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
const serial=v=>(Date.parse(v)-Date.UTC(1899,11,30))/86400000;
const ref=(sheet,c,r)=>"'"+sheet+"'!"+col(c)+r;
const range=(sheet,c,first,last)=>ref(sheet,c,first)+':'+col(c)+last;
const bgMonth=['януари','февруари','март','април','май','юни','юли','август','септември','октомври','ноември','декември'];
const categoryLabel=value=>({filter:'Филтри',oil:'Масла',antifreeze:'Антифриз',bulb:'Крушки',quick_coupling:'Бързи връзки',teeth:'Зъби',other:'Други'})[value]||str(value);
export const reportSheets=['Обобщение','Механици','Машини','Дейности','Материали','Работни карти','Вложени материали','Разпределение','Контрол'];
export function workbookModel(snapshot,summary){
  const [year,month]=snapshot.period.split('-').map(Number),period=bgMonth[month-1]+' '+year;
  const sheets=[],get=name=>sheets.find(s=>s.name===name);
  function make(name,title,headers,widths,roles=[],printRole='output'){
    const s={name,title,headers,widths,roles,printRole,cells:[],heights:{2:26,3:16,5:28,6:30},lastRow:7,lastColumn:Math.max(headers.length+1,4),freeze:name==='Обобщение'?0:6};
    sheets.push(s);put(s,2,2,title,'title');put(s,2,3,name,'subtitle');put(s,2,5,period,'note');put(s,1,6,'x','note');
    headers.forEach((v,i)=>put(s,i+2,6,v,'header'));return s;
  }
  function put(s,c,r,v,role='text',f){
    s.cells.push({c,r,v,role,...(f?{f}:{} )});s.lastRow=Math.max(s.lastRow,r);s.lastColumn=Math.max(s.lastColumn,c);
    if(typeof v==='string'&&role==='text'){
      const width=s.widths[c-2]||24;
      const lines=v.split(/\r?\n/).reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/Math.max(8,width-2))),0);
      s.heights[r]=Math.max(s.heights[r]||14,Math.min(409,lines*14));
    }
  }
  function formula(s,c,r,f,value,role='number'){put(s,c,r,value,role,f);}
  const sumRange=(sh,c,a,b)=>'=SUM('+range(sh,c,a,b)+')';
  const countRange=(sh,c,a,b)=>'=COUNTA('+range(sh,c,a,b)+')';
  const maps={vehicles:new Map(),activities:new Map(),materials:new Map(),mechanics:new Map()};
  const group=(map,key,data)=>{if(!map.has(key))map.set(key,{...data,key,index:map.size+1,members:[]});return map.get(key);};
  const cardRows=new Map(),materialGroups=[];
  const linked=new Map();for(const m of snapshot.materials){if(!linked.has(m.work_card_id))linked.set(m.work_card_id,[]);linked.get(m.work_card_id).push(m);}
  const main=make('Обобщение','Ар Си Техник. Месечен отчет',['Показател','Стойност','Мярка'],[43,17,15,3,26,54,10,10]);main.lastColumn=8;
  const mech=make('Механици','Дейности по механици',['Механик','Участия в карти','Разпределени чч'],[36,20,24],['text','integer','number']);
  put(mech,2,5,'Обща карта: часовете се разпределят по равно между механиците.','note');mech.heights[5]=34;
  const vehicles=make('Машини','Дейности по машини',['Машина','Рег. номер / ID','Работни карти','Човекочасове'],[35,38,19,21],['text','text','integer','number']);
  const activities=make('Дейности','Дейности за месеца',['Вид дейност / комбинация','Работни карти','Човекочасове'],[44,20,22],['text','integer','number']);
  const materials=make('Материали','Вложени материали по вид и мярка',['Категория','Наименование','Количество','Мярка','Карти с материала'],[22,45,19,16,24],['text','text','number','text','integer']);
  const cards=make('Работни карти','Работни карти за месеца',['Дата','Механици','Машина','Рег. номер','Клиент','Вид дейност','Човекочасове','Извършен ремонт','Обслужване','Ремонтни системи','Вид ремонт','Материали','Други материали','Км / мч','Изминати км','Бележки','Външна услуга','Бележка за външна услуга','ID заявка','Записано на (UTC)','ID карта'],[14,32,28,21,30,26,20,64,42,38,30,60,55,18,18,60,21,48,40,25,40],['date','text','text','text','text','text','number','text','text','text','text','text','text','text','integer','text','text','text','text','datetime','text'],'input');
  const details=make('Вложени материали','Подробно вложени материали',['ID материал','ID карта','Категория','Наименование','Количество','Мярка','Група','Първа позиция за картата','Код категория'],[40,40,22,44,19,16,12,23,20],['text','text','text','text','number','text','integer','integer','text'],'input');
  details.groupedColumns={first:8,last:10};
  const build=make('Разпределение','Разпределение на отчетените часове',['ID карта','Механик','Дата','Часове карта','Брой механици','Разпределени чч'],[40,33,14,20,20,23,3,40,20,20,20,18],['text','text','date','number','integer','number'],'support');
  put(build,9,6,'ID карта','header');put(build,10,6,'Група машина','header');put(build,11,6,'Група дейност','header');put(build,12,6,'Часове карта','header');put(build,13,6,'Брой карти','header');
  const control=make('Контрол','Проверка на пълнотата',['Показател','От базата','Във файла','Разлика'],[36,22,23,44],['text','number','number','number'],'support');
  snapshot.cards.forEach((c,i)=>{
    const r=i+7;cardRows.set(c.id,r);
    const vals=[serial(c.work_date+'T00:00:00Z'),str(c.mechanic),c.vehicle,c.reg_number,c.client,c.activity_type,Number(c.work_hours),c.repair_description,str(c.services),str(c.repair_systems),c.repair_type,(linked.get(c.id)||[]).map(m=>m.item_type+' — '+m.quantity+' '+m.unit).join('; '),c.other_materials,c.km_hours,c.km_traveled,c.notes,c.external_service?'Да':'Не',c.external_service_note,c.request_id,c.created_at?serial(c.created_at):null,c.id];
    vals.forEach((v,j)=>put(cards,j+2,r,v,cards.roles[j]));
    const vk=str(c.reg_number).trim().toUpperCase()||c.id,ak=str(c.activity_type).trim()||'Не е посочена';
    const vg=group(maps.vehicles,vk,{label:str(c.vehicle),firstRow:r}),ag=group(maps.activities,ak,{label:ak,firstRow:r});vg.members.push(c);ag.members.push(c);
    const names=[...new Set((Array.isArray(c.mechanic)?c.mechanic:[c.mechanic]).map(str).map(s=>s.trim()).filter(Boolean))];if(!names.length)names.push('Не е посочен');
    names.forEach(name=>group(maps.mechanics,name,{label:name}).members.push({card:c,row:r,count:names.length}));
    formula(build,9,r,'='+ref(cards.name,22,r),c.id,'text');put(build,10,r,vg.index,'integer');put(build,11,r,ag.index,'integer');formula(build,12,r,'='+ref(cards.name,8,r),Number(c.work_hours));formula(build,13,r,'=IF(I'+r+'="",0,1)',1,'integer');
  });
  const seenMaterials=new Set();snapshot.materials.forEach((m,i)=>{
    const key=JSON.stringify([m.category,m.item_type,m.unit]),g=group(maps.materials,key,{label:m.item_type,category:m.category,unit:m.unit});g.members.push(m);materialGroups.push(g.index);
    const unique=key+'|'+m.work_card_id,first=seenMaterials.has(unique)?0:1;seenMaterials.add(unique);
    [m.id,m.work_card_id,categoryLabel(m.category),m.item_type,Number(m.quantity),m.unit,g.index,first,m.category].forEach((v,j)=>put(details,j+2,i+7,v,details.roles[j]));
  });
  let allocationRow=7;[...maps.mechanics.values()].sort((a,b)=>a.label.localeCompare(b.label,'bg')).forEach((g,i)=>{
    const start=allocationRow;for(const entry of g.members){const r=allocationRow++;formula(build,2,r,'='+ref(cards.name,22,entry.row),entry.card.id,'text');put(build,3,r,g.label);formula(build,4,r,'='+ref(cards.name,2,entry.row),serial(entry.card.work_date+'T00:00:00Z'),'date');formula(build,5,r,'='+ref(cards.name,8,entry.row),Number(entry.card.work_hours));put(build,6,r,entry.count,'integer');formula(build,7,r,'=E'+r+'/F'+r,Number(entry.card.work_hours)/entry.count);}
    const r=i+7;put(mech,2,r,g.label);formula(mech,3,r,countRange(build.name,2,start,allocationRow-1),g.members.length,'integer');formula(mech,4,r,sumRange(build.name,7,start,allocationRow-1),g.members.reduce((n,e)=>n+Number(e.card.work_hours)/e.count,0));
  });
  const endCards=Math.max(7,snapshot.cards.length+6),endMaterials=Math.max(7,snapshot.materials.length+6);
  [...maps.vehicles.values()].sort((a,b)=>a.label.localeCompare(b.label,'bg')).forEach((g,i)=>{const r=i+7;formula(vehicles,2,r,'='+ref(cards.name,4,g.firstRow),g.label,'text');put(vehicles,3,r,g.key);formula(vehicles,4,r,'=SUMIFS('+range(build.name,13,7,endCards)+','+range(build.name,10,7,endCards)+','+g.index+')',g.members.length,'integer');formula(vehicles,5,r,'=SUMIFS('+range(build.name,12,7,endCards)+','+range(build.name,10,7,endCards)+','+g.index+')',g.members.reduce((n,c)=>n+Number(c.work_hours),0));});
  [...maps.activities.values()].sort((a,b)=>a.label.localeCompare(b.label,'bg')).forEach((g,i)=>{const r=i+7;put(activities,2,r,g.label);formula(activities,3,r,'=SUMIFS('+range(build.name,13,7,endCards)+','+range(build.name,11,7,endCards)+','+g.index+')',g.members.length,'integer');formula(activities,4,r,'=SUMIFS('+range(build.name,12,7,endCards)+','+range(build.name,11,7,endCards)+','+g.index+')',g.members.reduce((n,c)=>n+Number(c.work_hours),0));});
  [...maps.materials.values()].sort((a,b)=>a.label.localeCompare(b.label,'bg')).forEach((g,i)=>{const r=i+7;put(materials,2,r,categoryLabel(g.category));put(materials,3,r,g.label);formula(materials,4,r,'=SUMIFS('+range(details.name,6,7,endMaterials)+','+range(details.name,8,7,endMaterials)+','+g.index+')',g.members.reduce((n,m)=>n+Number(m.quantity),0));put(materials,5,r,g.unit);formula(materials,6,r,'=SUMIFS('+range(details.name,9,7,endMaterials)+','+range(details.name,8,7,endMaterials)+','+g.index+')',new Set(g.members.map(m=>m.work_card_id)).size,'integer');});
  function totals(s,countColumn,hoursColumn){if(!s.cells.some(c=>c.r>=7&&c.c===2))return;const r=s.lastRow+1;s.totalRow=r;put(s,2,r,'Общо','totalText');formula(s,countColumn,r,sumRange(s.name,countColumn,7,r-1),s.cells.filter(c=>c.c===countColumn&&c.r>=7&&c.r<r).reduce((n,c)=>n+Number(c.v),0),'totalInteger');formula(s,hoursColumn,r,sumRange(s.name,hoursColumn,7,r-1),summary.hours,'totalNumber');}
  totals(mech,3,4);totals(vehicles,4,5);totals(activities,3,4);
  if(mech.totalRow){put(mech,2,mech.totalRow+2,'Общият сбор е преди закръгляването.','note');mech.heights[mech.totalRow+2]=28;}
  const zeroCards=snapshot.cards.filter(c=>Number(c.work_hours)===0),zeroMaterials=snapshot.materials.filter(m=>Number(m.quantity)===0);
  const metrics=[['Работни карти',countRange(cards.name,22,7,endCards),summary.cardsCount,'брой'],['Отчетени човекочасове',sumRange(cards.name,8,7,endCards),summary.hours,'чч'],['Машини',countRange(vehicles.name,3,7,Math.max(7,maps.vehicles.size+6)),maps.vehicles.size,'брой'],['Механици',countRange(mech.name,2,7,Math.max(7,maps.mechanics.size+6)),maps.mechanics.size,'брой'],['Позиции с материали',countRange(details.name,2,7,endMaterials),summary.materialsCount,'брой'],['Записи с нулеви стойности','=COUNTIFS('+range(cards.name,22,7,endCards)+',"<>",'+range(cards.name,8,7,endCards)+',0)+COUNTIFS('+range(details.name,2,7,endMaterials)+',"<>",'+range(details.name,6,7,endMaterials)+',0)',zeroCards.length+zeroMaterials.length,'за проверка']];
  metrics.forEach(([label,f,value,unit],i)=>{put(main,2,i+7,label);formula(main,3,i+7,f,value,i===1?'number':'integer');put(main,4,i+7,unit);});
  put(main,6,6,'Работен лист','header');put(main,7,6,'Съдържание','header');
  [['Механици','Участия и разпределени човекочасове'],['Машини','Карти и човекочасове по машина'],['Дейности','Видове дейност и човекочасове'],['Материали','Количество по вид и мярка'],['Работни карти','Всички карти за месеца'],['Вложени материали','Всички отчетени позиции'],['Разпределение','Основа на справките'],['Контрол','Пълнота и редове за проверка']].forEach((row,i)=>row.forEach((v,j)=>put(main,j+6,i+7,v)));
  put(main,2,15,summary.cardsCount===0?'Няма работни карти за избрания месец.':'Нулевите стойности са описани в лист „Контрол“.','note');main.heights[15]=28;
  put(main,2,18,'Съставен на','text');put(main,3,18,new Intl.DateTimeFormat('bg-BG',{timeZone:'Europe/Sofia',dateStyle:'short',timeStyle:'short'}).format(new Date(snapshot.generated_at)),'text');
  ['Работни карти','Човекочасове','Позиции с материали'].forEach((label,i)=>{const r=i+7;put(control,2,r,label);put(control,3,r,[snapshot.controls.cards_count,snapshot.controls.work_hours,snapshot.controls.materials_count][i],i===1?'number':'integer');formula(control,4,r,'='+ref(main.name,3,[7,8,11][i]),[summary.cardsCount,summary.hours,summary.materialsCount][i],i===1?'number':'integer');formula(control,5,r,'=D'+r+'-C'+r,0,i===1?'number':'integer');});
  put(control,2,11,'Редове за проверка','header');control.heights[11]=22;
  ['Запис','Дата / материал','Машина / мярка','ID'].forEach((v,i)=>put(control,i+2,12,v,'header'));control.heights[12]=30;
  let issueRow=13;for(const c of zeroCards){put(control,2,issueRow,'Карта с 0 човекочаса');put(control,3,issueRow,serial(c.work_date+'T00:00:00Z'),'date');put(control,4,issueRow,str(c.vehicle));put(control,5,issueRow++,c.id);}
  for(const m of zeroMaterials){put(control,2,issueRow,'Материал с количество 0');put(control,3,issueRow,str(m.item_type));put(control,4,issueRow,str(m.unit));put(control,5,issueRow++,m.id);}
  if(issueRow===13)put(control,2,issueRow++,'Няма нулеви стойности.');
  const metaRow=Math.max(16,issueRow+2);put(control,2,metaRow,'Източник');put(control,3,metaRow,'Supabase / work_cards / work_card_materials');
  put(control,2,metaRow+1,'Период');put(control,3,metaRow+1,snapshot.start+' до '+snapshot.end_exclusive+' (краят не се включва)');
  put(control,2,metaRow+2,'Извлечено на (UTC)');put(control,3,metaRow+2,snapshot.generated_at);
  control.sourceLink={cell:'C'+metaRow,url:'https://supabase.com/dashboard/project/wcsdjfsohqanxcppcvvk/editor'};
  cards.conditionals=[{range:'H7:H'+endCards,formula:'AND($V7<>"",$H7=0)'}];details.conditionals=[{range:'F7:F'+endMaterials,formula:'AND($B7<>"",$F7=0)'}];
  main.conditionals=[{range:'C12',formula:'C12>0'}];control.conditionals=[{range:'E7:E9',formula:'ABS(E7)>0.000001'}];
  return {period:snapshot.period,generatedAt:snapshot.generated_at,sheets,summary,sourceControls:snapshot.controls};
}
