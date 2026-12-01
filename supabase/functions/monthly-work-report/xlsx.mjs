import template from './xlsx-template.mjs';
import {workbookModel} from './workbook-model.mjs';
import {zipFiles} from './zip.mjs';
const xml=value=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'�').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const column=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
function valueCell(cell){
  const address=column(cell.c)+cell.r,style=template.styles[cell.role]??template.styles.text;
  const prefix='<c r="'+address+'" s="'+style+'"';
  if(cell.f){
    const type=typeof cell.v==='string'?' t="str"':typeof cell.v==='boolean'?' t="b"':'';
    return prefix+type+'><f>'+xml(cell.f.replace(/^=/,''))+'</f><v>'+xml(typeof cell.v==='boolean'?Number(cell.v):cell.v)+'</v></c>';
  }
  if(cell.v==null)return prefix+' />';
  if(typeof cell.v==='number'){if(!Number.isFinite(cell.v))throw Error('Non-finite Excel value');return prefix+'><v>'+cell.v+'</v></c>';}
  if(typeof cell.v==='boolean')return prefix+' t="b"><v>'+Number(cell.v)+'</v></c>';
  // User text is always an inline string, never a formula or executable link.
  return prefix+' t="inlineStr"><is><t xml:space="preserve">'+xml(cell.v)+'</t></is></c>';
}
function sheetData(s){
  const cells=new Map(s.cells.map(c=>[c.r+':'+c.c,c]));
  for(let c=2;c<=s.lastColumn;c++)if(!cells.has('2:'+c))cells.set('2:'+c,{c,r:2,v:null,role:'title'});
  if(s.totalRow)for(let c=2;c<=s.lastColumn;c++)if(!cells.has(s.totalRow+':'+c))cells.set(s.totalRow+':'+c,{c,r:s.totalRow,v:null,role:'totalText'});
  const rows=new Map();for(const cell of cells.values()){if(!rows.has(cell.r))rows.set(cell.r,[]);rows.get(cell.r).push(cell);}
  return '<sheetData>'+[...rows.entries()].sort((a,b)=>a[0]-b[0]).map(([r,list])=>'<row r="'+r+'" ht="'+(s.heights[r]||14)+'" customHeight="1">'+list.sort((a,b)=>a.c-b.c).map(valueCell).join('')+'</row>').join('')+'</sheetData>';
}
function insertBeforeOptions(source,content){
  const match=source.match(/<(?:printOptions|pageMargins|pageSetup|headerFooter|drawing|tableParts)\b/);
  return match?source.slice(0,match.index)+content+source.slice(match.index):source.replace('</worksheet>',content+'</worksheet>');
}
export function buildWorkbook(snapshot,summary){
  const model=workbookModel(snapshot,summary),parts={...template.parts};
  for(let i=0;i<model.sheets.length;i++){
    const s=model.sheets[i],meta=template.sheets[i];if(s.name!==meta.name)throw Error('Workbook template order mismatch');
    let source=parts[meta.path].replace(/<sheetData\b[^>]*(?:\/>|>[\s\S]*?<\/sheetData>)/,sheetData(s));
    source=source.replace(/<dimension\b[^>]*\/>/,'');
    source=source.replace(/<sheetViews\b/,'<dimension ref="A1:'+column(s.lastColumn)+s.lastRow+'"/><sheetViews');
    const view=s.freeze?'<pane xSplit="'+(s.name==='Работни карти'?4:2)+'" ySplit="6" topLeftCell="'+(s.name==='Работни карти'?'E':'C')+'7" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="'+(s.name==='Работни карти'?'E':'C')+'7" sqref="'+(s.name==='Работни карти'?'E':'C')+'7"/>':'<selection activeCell="B7" sqref="B7"/>';
    source=source.replace(/<sheetViews\b[^>]*>[\s\S]*?<\/sheetViews>/,'<sheetViews><sheetView showGridLines="0" workbookViewId="0" tabSelected="'+(i===0?1:0)+'">'+view+'</sheetView></sheetViews>');
    source=source.replace(/<conditionalFormatting\b[^>]*>[\s\S]*?<\/conditionalFormatting>/g,'');
    const cf=(s.conditionals||[]).map((rule,index)=>'<conditionalFormatting sqref="'+rule.range+'"><cfRule type="expression" dxfId="0" priority="'+(index+1)+'"><formula>'+xml(rule.formula)+'</formula></cfRule></conditionalFormatting>').join('');
    if(cf)source=insertBeforeOptions(source,cf);
    if(s.groupedColumns)source=source.replace(/<col\b[^>]*\/>/g,tag=>{const n=Number(tag.match(/\bmin="(\d+)"/)?.[1]);return n>=s.groupedColumns.first&&n<=s.groupedColumns.last?tag.replace(/\bhidden="[01]"/,'hidden="1"').replace('/>',' outlineLevel="1" />'):tag;});
    if(s.sourceLink){
      const relPath=meta.path.replace(/\/([^/]+)$/,'/_rels/$1.rels'),existing=parts[relPath]||'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
      parts[relPath]=existing.replace('</Relationships>','<Relationship Id="MonthlySource" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="'+xml(s.sourceLink.url)+'" TargetMode="External"/></Relationships>');
      source=insertBeforeOptions(source,'<hyperlinks><hyperlink ref="'+s.sourceLink.cell+'" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="MonthlySource"/></hyperlinks>');
    }
    parts[meta.path]=source;
    for(const tablePath of meta.tables){
      const last=s.totalRow?s.totalRow-1:Math.max(7,s.lastRow),area='B6:'+column(s.headers.length+1)+last;
      parts[tablePath]=parts[tablePath].replace(/\bref="[^"]*"/g,'ref="'+area+'"');
    }
  }
  let book=parts['xl/workbook.xml'];
  book=book.replace(/<bookViews\b[^>]*>[\s\S]*?<\/bookViews>/,'').replace('<sheets>','<bookViews><workbookView activeTab="0" firstSheet="0"/></bookViews><sheets>');
  book=book.replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g,(all,attrs,content)=>{
    if(!/name="_xlnm\.Print_Area"/.test(attrs))return all;
    const index=Number(attrs.match(/localSheetId="(\d+)"/)?.[1]),s=model.sheets[index];
    if(!s||s.printRole!=='output')return all;
    return '<definedName'+attrs+'>'+xml("'"+s.name+"'!$B$2:$"+column(s.lastColumn)+'$'+s.lastRow)+'</definedName>';
  });
  const calc='<calcPr calcMode="autoNoTable" fullCalcOnLoad="1" forceFullCalc="1" iterate="1" iterateCount="100" iterateDelta="0.001"/>';
  book=/<calcPr\b/.test(book)?book.replace(/<calcPr\b[^>]*\/>/,calc):book.replace('</workbook>',calc+'</workbook>');
  parts['xl/workbook.xml']=book;
  return {bytes:zipFiles(Object.entries(parts).map(([name,content])=>({name,content})),snapshot.generated_at,{allowPaths:true}),model};
}
