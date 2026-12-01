import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildReport} from '../supabase/functions/monthly-work-report/report.mjs';
export async function writeMonthlyReport(snapshot,folder){
  const report=await buildReport(snapshot);await mkdir(folder,{recursive:true});
  for(const file of [...report.files,report.manifest,report.archive])await writeFile(path.join(folder,file.name),Buffer.from(file.content_base64,'base64'));
  return {period:report.period,controls:report.controls,warnings:report.summary.warnings,archive:path.join(folder,report.archive.name),archiveSha256:report.archive.sha256};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2])throw Error('Usage: node scripts/generate-monthly-report.mjs snapshot.json [output-folder]');
  const snapshot=JSON.parse(await readFile(process.argv[2],'utf8'));
  const folder=path.resolve(process.argv[3]||path.join(fileURLToPath(new URL('../outputs/monthly-reports/',import.meta.url)),snapshot.period));
  console.log(JSON.stringify(await writeMonthlyReport(snapshot,folder),null,2));
}
