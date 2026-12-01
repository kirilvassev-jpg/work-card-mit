import {buildWorkbook} from './xlsx.mjs';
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
export async function sha256(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? encoder.encode(value) : value)), byte => byte.toString(16).padStart(2, '0')).join('');
}
// SharePoint's vti_writevalidationtoken records this hash BEFORE Office metadata promotion.
// QuickXorHash is an upload checksum, not a cryptographic signature; retain SHA-256 too.
// Algorithm: https://learn.microsoft.com/en-us/onedrive/developer/code-snippets/quickxorhash
export function quickXorHash(bytes) {
  const hash=new Uint8Array(20);
  for(let i=0,position=0;i<bytes.length;i++,position=(position+11)%160){
    const index=position>>3,shift=position&7;
    hash[index]^=(bytes[i]<<shift)&255;
    if(shift)hash[(index+1)%20]^=bytes[i]>>(8-shift);
  }
  let length=BigInt(bytes.length);
  for(let i=12;i<20;i++,length>>=8n)hash[i]^=Number(length&255n);
  return base64(hash);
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
export async function buildReport(snapshot) {
  const summary=summarizeSnapshot(snapshot),{bytes,model}=buildWorkbook(snapshot,summary);
  const archive={name:'Ар_Си_Техник_Месечен_отчет_'+snapshot.period+'.xlsx',content_base64:base64(bytes),sha256:await sha256(bytes),quick_xor_hash:quickXorHash(bytes),bytes:bytes.length,content_type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
  return {schema_version:2,period:snapshot.period,source:snapshot.source,complete:true,controls:snapshot.controls,summary,worksheets:model.sheets.map(s=>s.name),archive};
}
