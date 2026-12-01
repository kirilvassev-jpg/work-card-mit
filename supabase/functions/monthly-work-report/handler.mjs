import {buildReport, currentMonth, previousMonth, monthBounds} from './report.mjs';
const encoder = new TextEncoder();
async function sameToken(a, b) {
  const hashes = await Promise.all([a,b].map(value => crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const first = new Uint8Array(hashes[0]), second = new Uint8Array(hashes[1]);let diff=0;
  for (let i=0;i<first.length;i++) diff |= first[i] ^ second[i];
  return diff === 0;
}
export function createMonthlyReportHandler(config, deps = {}) {
  const fetcher = deps.fetch || fetch, now = deps.now || (() => new Date());
  const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
  return async request => {
    if (request.method !== 'POST') return json({error:'Използвай POST.'},405);
    if (!config.syncToken || !config.supabaseUrl || !config.serviceKey) return json({error:'Липсва сървърна конфигурация.'},503);
    const token = request.headers.get('x-sync-token') || '';
    if (!token || token.length > 4096 || !(await sameToken(token,config.syncToken))) return json({error:'Невалиден ключ за отчет.'},401);
    let input;
    try {const raw=await request.text();if(raw.length>1024)return json({error:'Твърде голяма заявка.'},413);input=JSON.parse(raw);}
    catch {return json({error:'Невалиден JSON.'},400);}
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key=>key!=='month')) return json({error:'Позволено е само полето month.'},400);
    const month=input.month ?? previousMonth(now());
    try {monthBounds(month);if(month>=currentMonth(now()))throw Error('Избери приключил месец.');}
    catch {return json({error:'Избери приключил месец във формат YYYY-MM.'},400);}
    try {
      const response=await fetcher(config.supabaseUrl+'/rest/v1/rpc/work_card_monthly_snapshot',{
        method:'POST',headers:{apikey:config.serviceKey,Authorization:'Bearer '+config.serviceKey,'Content-Type':'application/json'},
        body:JSON.stringify({p_month:month+'-01'}),signal:AbortSignal.timeout(35000)
      });
      if(!response.ok)return json({error:'Данните за отчета не са прочетени. Архивът не е създаден.'},502);
      const raw=await response.text();
      if(raw.length>4000000)return json({error:'Отчетът надхвърля допустимия размер. Не е създаден частичен архив.'},413);
      const snapshot=JSON.parse(raw);
      if(snapshot.period!==month)throw Error('Wrong month');
      return json(await buildReport(snapshot,{includeFiles:false}));
    } catch {return json({error:'Неуспешна проверка на данните. Архивът не е създаден.'},502);}
  };
}
