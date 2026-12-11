import {recipe} from './menu.js';
import {demand,quantity,text,Refusal} from './rules.js';
import {inventory,allocate} from '../ingredients/allocation.js';
import {title} from '../ingredients/pantry.js';

export const seats = ['folds','cold'];

function active(work) {
  demand(['draft','reserved'].includes(work.state),'inactive','小组已经开始演示，不能再提交分席提案或合案',409);
  demand(!work.joint,'already_joint','这个小组已经办理拼堂合案',409);
  demand(work.allocation.every(part => !part.issued),'inactive','小组已经发放批次，不能再提交分席提案或合案',409);
}

function proposals(work) {
  return {...(work.seats ?? {})};
}

function pair(value) {
  if (value === undefined || value === null || value === '') return null;
  const list = Array.isArray(value) ? value : String(value).split(',');
  demand(list.length === 2 && list.every(item => typeof item === 'string'),
    'bad_text','请指定两套菜单',422);
  return list.map(item => item.trim());
}

function unified(work,input) {
  const held = proposals(work);
  const pastry = held.folds;
  const cold = held.cold;
  demand(pastry && cold,'seat_missing','两席尚未提交分席提案',409,{seats:held});
  const chosen = pair(input.menus);
  const given = input.count !== undefined && input.count !== null && input.count !== '';
  const count = given ? quantity(input.count,1,10,'学员人数') : null;
  const menus = chosen ?? [pastry.menu,cold.menu];
  demand(menus[0] !== menus[1],'seat_disagreement','请指定两套不同菜单',409,
    {seats:held,reason:'same_menu'});
  demand(given || pastry.count === cold.count,'seat_disagreement',
    '两席拟定人数不一致，请指定统一人数',409,{seats:held,reason:'count_mismatch'});
  for (const menu of menus) recipe(menu);
  const sameLabel = pastry.label && pastry.label === cold.label ? pastry.label : null;
  const label = input.label === undefined || input.label === null || input.label === ''
    ? (sameLabel ?? work.plan.label)
    : text(input.label,'小组名称',42);
  return {menus,count:count ?? pastry.count,label,seats:held};
}

export function mergedPlan(menus,count,label) {
  const dishes = menus.map(recipe);
  const rows = [];
  for (const dish of dishes) {
    for (const part of dish.supplies) {
      const row = rows.find(item => item.food === part.food);
      if (row) row.each += part.each;
      else rows.push({food:part.food,name:title(part.food),each:part.each});
    }
  }
  for (const row of rows) row.grams = row.each * count;
  const steps = dishes.flatMap(dish => dish.steps.map(step => ({...step,menu:dish.id})));
  return {label,menu:menus[0],menus:[...menus],joint:true,count,rows,steps};
}

export function proposeSeat(work,input,at) {
  active(work);
  demand(seats.includes(input.seat),'bad_seat','没有这个分席席位',422);
  const menu = recipe(input.menu).id;
  const count = quantity(input.count,1,10,'学员人数');
  const label = text(input.label,'小组名称',42);
  const prior = work.seats?.[input.seat];
  demand(input.seatRevision === undefined || input.seatRevision === (prior?.revision ?? 0),
    'stale_seat','本席提案已更新，请刷新本席',409,{revision:prior?.revision ?? 0});
  const seat={seat:input.seat,menu,count,label,revision:(prior?.revision??0)+1,at};
  return {...work,revision:work.revision+1,seats:{...proposals(work),[input.seat]:seat},
    history:[...work.history,{kind:'propose',seat:input.seat,at}]};
}

export function jointInspect(work,input,works) {
  const held = proposals(work);
  let spec = null;
  let problem = null;
  try {
    active(work);
    spec = unified(work,input);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    problem = {code:error.code,message:error.message,status:error.status,facts:error.facts};
  }
  const base = {revision:work.revision,state:work.state,seats:held,
    joint:work.joint?{count:work.joint.count,menus:work.joint.menus}:null};
  if (!held.folds || !held.cold) base.defaults={label:work.plan.label,count:work.plan.count};
  if (!spec) return {...base,unified:null,problem,rows:[],allocation:[],shortages:[],ready:false};
  const plan = mergedPlan(spec.menus,spec.count,spec.label);
  const available = inventory(works,work.id);
  const proposed = allocate(plan,available);
  const free = new Map();
  for (const batch of available) free.set(batch.food,(free.get(batch.food) ?? 0)+batch.free);
  return {...base,unified:{menus:spec.menus,count:spec.count,label:spec.label},problem:null,
    rows:plan.rows.map(row => ({food:row.food,each:row.each,grams:row.grams,
      available:free.get(row.food) ?? 0,
      missing:Math.max(0,row.grams-(free.get(row.food) ?? 0))})),
    allocation:proposed.allocation.map(row=>({lot:row.lot,grams:row.grams})),
    shortages:proposed.shortages.map(row=>({food:row.food,missing:row.missing})),
    ready:proposed.ready,total:plan.rows.reduce((sum,row)=>sum+row.grams,0)};
}

export function jointConfirm(work,input,works,at) {
  active(work);
  const spec = unified(work,input);
  const plan = mergedPlan(spec.menus,spec.count,spec.label);
  const proposed = allocate(plan,inventory(works,work.id));
  demand(proposed.ready,'shortage','合并备料不足，原锁定与工作状态保持不变',409,
    {shortages:proposed.shortages});
  const joint = {menus:spec.menus,count:spec.count,label:spec.label,at,
    seats:spec.seats,steps:plan.steps.map(step=>step.id)};
  return {...work,revision:work.revision+1,state:'reserved',plan,
    allocation:proposed.allocation,joint,history:[...work.history,{kind:'joint',at}]};
}
