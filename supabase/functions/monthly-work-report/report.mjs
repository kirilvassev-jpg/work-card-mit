import {zipFiles} from './zip.mjs';
const encoder = new TextEncoder();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const rounded = value => Number(value.toFixed(8));
const sum = values => rounded(values.reduce((a, b) => a + b, 0));
const text = value => value == null ? '' : Array.isArray(value) ? value.join(', ') : String(value);
const numeric = (value, label, positive = false) => {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value)) || (positive && Number(value) <= 0)) throw Error('Невалидно число: ' + label);
  return Number(value);
};
export function monthBounds(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '2000-01' || month > '9998-12') throw Error('Невалиден месец. Използвай YYYY-MM.');
  const [year, part] = month.split('-').map(Number);
  return {start: month + '-01', end: (part === 12 ? String(year + 1) + '-01' : String(year) + '-' + String(part + 1).padStart(2, '0')) + '-01'};
}
export function currentMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit'}).formatToParts(now);
  return parts.find(x => x.type === 'year').value + '-' + parts.find(x => x.type === 'month').value;
}
export function previousMonth(now = new Date()) {
  const [year, part] = currentMonth(now).split('-').map(Number);
  return part === 1 ? String(year - 1) + '-12' : String(year) + '-' + String(part - 1).padStart(2, '0');
}
export function csv(headers, rows) {
  const cell = value => {
    let s = text(value);
    // Text in CSV must never execute as an Excel formula. Numeric cells remain numeric.
    if (typeof value !== 'number' && /^[\s\uFEFF]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
export async function sha256(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? encoder.encode(value) : value)), byte => byte.toString(16).padStart(2, '0')).join('');
}
function sortedGroups(groups) {return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'bg'));}
function addGroup(groups, key, label, card, hours) {
  if (!groups.has(key)) groups.set(key, {label, cards: new Set(), hours: []});
  const group = groups.get(key);group.cards.add(card.id);group.hours.push(hours);
}
export function summarizeSnapshot(snapshot) {
  const {start, end} = monthBounds(snapshot.period);
  if (snapshot.schema_version !== 1 || snapshot.source !== 'work-card-mit:work_cards' || snapshot.start !== start || snapshot.end_exclusive !== end) throw Error('Непознат източник или период на отчета.');
  if (!Array.isArray(snapshot.cards) || !Array.isArray(snapshot.materials)) throw Error('Липсват подробните данни.');
  if (!Number.isFinite(Date.parse(snapshot.generated_at))) throw Error('Липсва дата на извличане.');
  const ids = new Set(), materialIds = new Set(), warnings = [];
  const mechanics = new Map(), vehicles = new Map(), activities = new Map(), materials = new Map();
  const hours = [];
  for (const card of snapshot.cards) {
    if (!uuid.test(card.id) || ids.has(card.id)) throw Error('Липсващ или дублиран ID на карта.');
    ids.add(card.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(card.work_date) || card.work_date < start || card.work_date >= end) throw Error('Карта извън отчетния период.');
    const h = numeric(card.work_hours, 'човекочасове');
    if (h < 0) throw Error('Отрицателни човекочасове.');
    if (h === 0) warnings.push('Карта с 0 човекочаса: ' + card.id);
    hours.push(h);
    const names = [...new Set((Array.isArray(card.mechanic) ? card.mechanic : [card.mechanic]).map(text).map(s => s.trim()).filter(Boolean))];
    if (!names.length) {names.push('Не е посочен');warnings.push('Карта без механик: ' + card.id);}
    names.forEach(name => addGroup(mechanics, name, name, card, h / names.length));
    const reg = text(card.reg_number).trim().toUpperCase();
    addGroup(vehicles, reg || card.id, [text(card.vehicle), reg || 'Без номер'].join(' — '), card, h);
    const activity = text(card.activity_type).trim() || 'Не е посочена';
    addGroup(activities, activity, activity, card, h);
  }
  for (const item of snapshot.materials) {
    if (!uuid.test(item.id) || materialIds.has(item.id) || !ids.has(item.work_card_id)) throw Error('Невалиден, дублиран или несвързан материал.');
    materialIds.add(item.id);
    const quantity = numeric(item.quantity, 'количество материал');
    if (quantity < 0) throw Error('Отрицателно количество материал.');
    if (quantity === 0) warnings.push('Материал с количество 0: ' + item.id + ' / карта ' + item.work_card_id);
    if (![item.category, item.item_type, item.unit].every(x => typeof x === 'string' && x.trim())) throw Error('Непълен материал.');
    const key = JSON.stringify([item.category, item.item_type, item.unit]);
    if (!materials.has(key)) materials.set(key, {category: item.category, label: item.item_type, unit: item.unit, quantities: [], cards: new Set()});
    const group = materials.get(key);group.quantities.push(quantity);group.cards.add(item.work_card_id);
  }
  const totalHours = sum(hours), control = snapshot.controls;
  if (!control || control.cards_count !== ids.size || control.materials_count !== materialIds.size || Math.abs(numeric(control.work_hours, 'контролни часове') - totalHours) > 0.000001) throw Error('Непълен отчет: подробните данни не съвпадат с контролите от базата.');
  const groupRows = map => sortedGroups(map).map(group => [group.label, group.cards.size, sum(group.hours)]);
  return {cardsCount: ids.size, materialsCount: materialIds.size, vehiclesCount: vehicles.size, hours: totalHours, warnings, mechanics: groupRows(mechanics), vehicles: groupRows(vehicles), activities: groupRows(activities), materials: sortedGroups(materials).map(group => [group.category, group.label, sum(group.quantities), group.unit, group.cards.size])};
}
function base64(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return btoa(binary);
}
export async function buildReport(snapshot, {includeFiles=true}={}) {
  const summary = summarizeSnapshot(snapshot), month = snapshot.period;
  const number = value => value == null ? '' : numeric(value, 'числово поле');
  const linked = new Map();
  for (const item of snapshot.materials) {if (!linked.has(item.work_card_id)) linked.set(item.work_card_id, []);linked.get(item.work_card_id).push(item);}
  const rawFiles = [
    ['Работни_карти_' + month + '.csv', csv(['ID карта','Дата на работа','Механици','Машина','Регистрационен / инвентарен номер','Клиент','Вид дейност','Обслужване','Ремонтни системи','Вид ремонт','Извършен ремонт','Човекочасове','Материали','Други материали','Км / мч','Изминати км','Бележки','ID сервизна заявка','Външна услуга','Бележка за външна услуга','Записано на'], snapshot.cards.map(c => [c.id,c.work_date,c.mechanic,c.vehicle,c.reg_number,c.client,c.activity_type,c.services,c.repair_systems,c.repair_type,c.repair_description,number(c.work_hours),(linked.get(c.id) || []).map(m => m.item_type + ' — ' + m.quantity + ' ' + m.unit).join('; '),c.other_materials,c.km_hours,number(c.km_traveled),c.notes,c.request_id,c.external_service ? 'Да' : 'Не',c.external_service_note,c.created_at]))],
    ['Материали_' + month + '.csv', csv(['ID материал','ID карта','Категория','Наименование','Количество','Мярка'], snapshot.materials.map(m => [m.id,m.work_card_id,m.category,m.item_type,number(m.quantity),m.unit]))],
    ['Механици_' + month + '.csv', csv(['Механик','Участия в карти','Разпределени човекочасове'], summary.mechanics)],
    ['Машини_' + month + '.csv', csv(['Машина и номер','Работни карти','Човекочасове'], summary.vehicles)],
    ['Дейности_' + month + '.csv', csv(['Вид дейност / комбинация','Работни карти','Човекочасове'], summary.activities)],
    ['Обобщени_материали_' + month + '.csv', csv(['Категория','Наименование','Общо количество','Мярка','Карти с материала'], summary.materials)],
    ['Обобщение_' + month + '.csv', csv(['Показател','Стойност'], [['Дружество','Ар Си Техник'],['Месец',month],['Работни карти',summary.cardsCount],['Човекочасове',summary.hours],['Машини',summary.vehiclesCount],['Позиции с материали',summary.materialsCount],['Източник','Supabase / work_cards / work_card_materials'],['Период','По work_date; от ' + snapshot.start + ' до ' + snapshot.end_exclusive + ' (краят не се включва)'],['Извлечено на',snapshot.generated_at],['Часова зона','Europe/Sofia'],['Разпределение по механици','Часовете на обща карта се разпределят по равно между посочените механици. Участията в карти могат да надвишават броя карти.'],['Предупреждения',summary.warnings.join('; ') || 'Няма'],['Празен месец',summary.cardsCount === 0 ? 'Да — базата върна 0 работни карти за периода.' : 'Не']])],
    ['Данни_' + month + '.json', JSON.stringify(snapshot, null, 2) + '\n']
  ];
  const files = [];
  for (const [name, content] of rawFiles) files.push({name,content_base64:base64(content),sha256:await sha256(content),bytes:encoder.encode(content).length,content_type:name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8'});
  const manifest = {schema_version:1,company:'Ар Си Техник',source:snapshot.source,period:month,generated_at:snapshot.generated_at,time_zone:'Europe/Sofia',complete:true,controls:snapshot.controls,card_ids:[...snapshot.cards.map(c => c.id)].sort(),material_ids:[...snapshot.materials.map(m => m.id)].sort(),warnings:summary.warnings,files:files.map(({content_base64,...file}) => file)};
  const content = JSON.stringify(manifest,null,2) + '\n';
  const manifestFile={name:'Контрол_' + month + '.json',content_base64:base64(content),sha256:await sha256(content),bytes:encoder.encode(content).length,content_type:'application/json; charset=utf-8'};
  const zipped=zipFiles([...rawFiles.map(([name,content])=>({name,content})),{name:manifestFile.name,content}],snapshot.generated_at);
  const checksum=await sha256(zipped),stamp=snapshot.generated_at.replace(/[^0-9]/g,'').slice(0,17);
  const archive={name:'Ар_Си_Техник_' + month + '_' + stamp + '_' + checksum.slice(0,12) + '.zip',content_base64:base64(zipped),sha256:checksum,bytes:zipped.length,content_type:'application/zip'};
  return {schema_version:1,period:month,source:snapshot.source,complete:true,controls:snapshot.controls,summary,...(includeFiles?{files,manifest:manifestFile}:{}),archive};
}
