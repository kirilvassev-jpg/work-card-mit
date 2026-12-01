import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {workbookModel} from '../supabase/functions/monthly-work-report/workbook-model.mjs';

export const roleFormats={
  text:{font:{name:'Calibri',size:10,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'left',wrapText:true},
  integer:{font:{name:'Calibri',size:10,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'right',numberFormat:'#,##0'},
  number:{font:{name:'Calibri',size:10,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'right',numberFormat:'#,##0.00'},
  date:{font:{name:'Calibri',size:10,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'center',numberFormat:'dd.mm.yyyy'},
  datetime:{font:{name:'Calibri',size:10,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'center',numberFormat:'dd.mm.yyyy hh:mm'},
  title:{font:{name:'Calibri',size:14,bold:true,color:'#233B50'},verticalAlignment:'center',horizontalAlignment:'left',borders:{bottom:{style:'thin',color:'#CBD5E1'}}},
  subtitle:{font:{name:'Calibri',size:10,color:'#64748B'},verticalAlignment:'center',horizontalAlignment:'left'},
  note:{font:{name:'Calibri',size:10,italic:true,color:'#64748B'},verticalAlignment:'center',horizontalAlignment:'left',wrapText:true},
  header:{font:{name:'Calibri',size:10,bold:true,color:'#263445'},verticalAlignment:'center',horizontalAlignment:'center',fill:'#F2F2F2',wrapText:true},
  totalText:{font:{name:'Calibri',size:10,bold:true,color:'#233B50'},verticalAlignment:'center',horizontalAlignment:'left',borders:{top:{style:'thin',color:'#CBD5E1'}}},
  totalInteger:{font:{name:'Calibri',size:10,bold:true,color:'#233B50'},verticalAlignment:'center',horizontalAlignment:'right',numberFormat:'#,##0',borders:{top:{style:'thin',color:'#CBD5E1'}}},
  totalNumber:{font:{name:'Calibri',size:10,bold:true,color:'#233B50'},verticalAlignment:'center',horizontalAlignment:'right',numberFormat:'#,##0.00',borders:{top:{style:'thin',color:'#CBD5E1'}}}
};

export async function makeMonthlyTemplate({Workbook,SpreadsheetFile},folder){
  const snapshot={schema_version:1,source:'work-card-mit:work_cards',period:'2000-01',start:'2000-01-01',end_exclusive:'2000-02-01',generated_at:'2000-02-01T04:30:00Z',cards:[],materials:[],controls:{cards_count:0,materials_count:0,work_hours:0}};
  const model=workbookModel(snapshot,{cardsCount:0,materialsCount:0,vehiclesCount:0,hours:0,warnings:[]});
  const workbook=Workbook.create();
  for(const s of model.sheets)workbook.worksheets.add(s.name);
  for(const s of model.sheets){
    const sheet=workbook.worksheets.getItem(s.name);sheet.showGridLines=false;
    sheet.getRangeByIndexes(0,0,Math.max(20,s.lastRow),Math.max(14,s.lastColumn)).format={font:{name:'Calibri',size:10},verticalAlignment:'center'};
    sheet.getRange('A:A').format.columnWidth=2.7109375; // Excel width 2.00 with Calibri 11 Normal.
    s.widths.forEach((width,i)=>sheet.getRangeByIndexes(0,i+1,1,1).format.columnWidth=width);
    for(const cell of s.cells){const range=sheet.getCell(cell.r-1,cell.c-1);range.values=[[typeof cell.v==='string'&&cell.v.startsWith('=')?"'"+cell.v:cell.v]];range.format=roleFormats[cell.role]||roleFormats.text;if(cell.f)range.formulas=[[cell.f]];}
    sheet.getRangeByIndexes(1,1,1,s.lastColumn-1).format=roleFormats.title;
    if(s.freeze){sheet.freezePanes.freezeRows(s.freeze);sheet.freezePanes.freezeColumns(s.name==='Работни карти'?4:2);}
    for(const [row,height]of Object.entries(s.heights))sheet.getRangeByIndexes(Number(row)-1,1,1,s.lastColumn-1).format.rowHeight=height;
    for(const cf of s.conditionals||[])sheet.getRange(cf.range).conditionalFormats.addCustom(cf.formula,{fill:'#FEF2F2',font:{color:'#B91C1C',bold:true}});
    if(['Механици','Машини','Дейности','Материали','Работни карти','Вложени материали'].includes(s.name)){
      const lastColumn=String.fromCharCode(65+s.headers.length),table=sheet.tables.add('B6:'+lastColumn+'7',true,'MonthlyTable'+(model.sheets.indexOf(s)+1));table.style='TableStyleLight1';table.showBandedRows=false;
    }
  }
  // Style probes belong only to the non-business template. Runtime replaces all sheetData.
  const probes=[];let row=1;for(const [role,format]of Object.entries(roleFormats)){const cell=workbook.worksheets.getItemAt(0).getCell(row-1,25);cell.values=[[role.includes('date')?45000:role.includes('number')||role.includes('Integer')?1.5:role]];cell.format=format;probes.push({role,cell:'Z'+row});row++;}
  workbook.recalculate();await mkdir(folder,{recursive:true});
  await(await SpreadsheetFile.exportXlsx(workbook)).save(path.join(folder,'template.xlsx'));
  await writeFile(path.join(folder,'template-probes.json'),JSON.stringify({probes,sheets:model.sheets.map(s=>({name:s.name,widths:s.widths,roles:s.roles,printRole:s.printRole,freeze:s.freeze}))},null,2));
  return {folder,sheets:model.sheets.length};
}

export async function reviewMonthlyWorkbook({Workbook,SpreadsheetFile,FileBlob},file,folder){
  const workbook=await SpreadsheetFile.importXlsx(await FileBlob.load(file));
  // Reapply custom date formats after import for the preview renderer.
  workbook.worksheets.getItem('Работни карти').getRange('B7:B1000').setNumberFormat('dd.mm.yyyy');
  workbook.worksheets.getItem('Разпределение').getRange('D7:D2000').setNumberFormat('dd.mm.yyyy');
  workbook.recalculate();await mkdir(folder,{recursive:true});
  const inspect=await workbook.inspect({kind:'region',sheetId:'Обобщение',range:'B6:D12',maxChars:2200});
  await writeFile(path.join(folder,'summary-inspect.txt'),inspect.ndjson);
  const errors=await workbook.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:30},maxChars:1500});
  await writeFile(path.join(folder,'formula-errors.txt'),errors.ndjson);
  const ranges={'Обобщение':'B2:G19','Механици':'B2:D18','Машини':'B2:E15','Дейности':'B2:D14','Материали':'B2:F15','Работни карти':'B2:I11','Вложени материали':'B2:G13','Разпределение':'B2:G14','Контрол':'B2:E20'};
  for(const [sheetName,range]of Object.entries(ranges)){const preview=await workbook.render({sheetName,range,scale:1.3,format:'png'});await writeFile(path.join(folder,sheetName+'.png'),new Uint8Array(await preview.arrayBuffer()));}
  const hours=workbook.worksheets.getItem('Работни карти').getRange('H7'),before=hours.values[0][0];
  const original=workbook.worksheets.getItem('Обобщение').getRange('C8').values[0][0];
  hours.values=[[Number(before)+1]];workbook.recalculate();
  const changed=workbook.worksheets.getItem('Обобщение').getRange('C8').values[0][0];
  if(Math.abs(changed-original-1)>0.000001)throw Error('Summary does not recalculate with the card source');
  const mismatch=workbook.worksheets.getItem('Контрол').getRange('E8').values[0][0];
  if(Math.abs(mismatch-1)>0.000001)throw Error('Independent control does not detect changed hours');
  hours.values=[[before]];workbook.recalculate();
  return {file,originalHours:original,recalculationVerified:true,controlMismatchVerified:true,sheets:Object.keys(ranges).length};
}
