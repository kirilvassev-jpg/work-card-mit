import json,re,posixpath
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as E
ns={'x':'http://schemas.openxmlformats.org/spreadsheetml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships','p':'http://schemas.openxmlformats.org/package/2006/relationships'}
probes=json.loads(Path('.cache/monthly-xlsx-template/template-probes.json').read_text(encoding='utf-8'))
with ZipFile('.cache/monthly-xlsx-template/template.xlsx') as z:
    parts={name:z.read(name).decode('utf-8') for name in z.namelist()}
    root=E.fromstring(parts['xl/worksheets/sheet1.xml'])
    styles={p['role']:int(root.find('.//x:c[@r="'+p['cell']+'"]',ns).get('s','0')) for p in probes['probes']}
    book=E.fromstring(parts['xl/workbook.xml'])
    rels=E.fromstring(parts['xl/_rels/workbook.xml.rels'])
    paths={n.get('Id'):posixpath.normpath(posixpath.join('xl',n.get('Target'))) if not n.get('Target').startswith('/') else n.get('Target')[1:] for n in rels}
    sheets=[]
    for sheet,p in zip(book.find('x:sheets',ns),probes['sheets']):
        path=paths[sheet.get('{'+ns['r']+'}id')]
        doc=E.fromstring(parts[path]);sheetrels=posixpath.join(posixpath.dirname(path),'_rels',posixpath.basename(path)+'.rels')
        tables=[]
        if sheetrels in parts:
            for rel in E.fromstring(parts[sheetrels]):
                if rel.get('Type','').endswith('/table'):
                    tables.append(posixpath.normpath(posixpath.join(posixpath.dirname(path),rel.get('Target'))) if not rel.get('Target').startswith('/') else rel.get('Target')[1:])
        sheets.append({'name':sheet.get('name'),'path':path,'tables':tables,'printRole':p['printRole']})
    for name,value in list(parts.items()):
        value=re.sub(r'(<\/?)x:',r'\1',value).replace('xmlns:x="'+ns['x']+'"','xmlns="'+ns['x']+'"')
        if name.startswith('xl/worksheets/sheet') and name.endswith('.xml'):
            value=re.sub(r'<sheetData\b[^>]*>.*?</sheetData>','<sheetData />',value,flags=re.S)
        parts[name]=value
    assert 'xl/calcChain.xml' not in parts
    assert all('sample' not in parts[s['path']] for s in sheets)
    payload={'authoring':'@oai/artifact-tool; Calibri matches supplied workbook; no business rows in this template','styles':styles,'sheets':sheets,'parts':parts}
    out=Path('supabase/functions/monthly-work-report/xlsx-template.mjs')
    out.write_text('// Generated from the Artifact Tool workbook template. Rebuild through scripts/build-monthly-workbook-template.mjs.\nexport default '+json.dumps(payload,ensure_ascii=False,separators=(',',':'))+';\n',encoding='utf-8')
    print(json.dumps({'styles':styles,'sheets':len(sheets),'parts':len(parts),'bytes':out.stat().st_size},ensure_ascii=False))

