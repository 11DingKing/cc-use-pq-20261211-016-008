import {title} from '../ingredients/pantry.js';
import {lesson,recipe,planLesson,menuTitles} from './menu.js';
import {demand} from './rules.js';

export function overview(record) {
  demand(record,'no_record','这个小组尚未结课',404);
  const menus = record.plan.menus ?? [record.plan.menu];
  return {
    id:record.id,label:record.plan.label,count:record.plan.count,
    menu:menus.map(id => recipe(id).title).join(' + '),menus,
    joint:Boolean(record.plan.joint),at:record.at,revision:record.revision,
    ingredients:record.plan.rows.length,steps:Object.keys(record.done).length,
  };
}

export function detail(record) {
  const head = overview(record);
  return {...head,
    materials:record.plan.rows.map(row => ({
      ...row,lots:record.allocation.filter(item => item.food === row.food).map(({lot,issued}) => ({lot,issued})),
    })),
    completed:record.plan.steps.map(step => ({
      ...step,at:record.done[step.id],
      explanation:step.explanation ?? lesson(record.plan.menu,step.id).explanation,
    })),
  };
}

export function printable(record) {
  const summary = detail(record);
  const lines = [
    '中餐工坊 · 课后记录',summary.label,summary.menu+' · '+summary.count+' 人',
  ];
  if (summary.menus.length > 1) lines.push('双菜拼堂 · '+menuTitles({menus:summary.menus}).join(' + '));
  lines.push(
    '工作版 '+summary.revision,'签发 '+summary.at,'','备料明细');
  for (const row of summary.materials) {
    lines.push(row.name+' · '+row.grams+' g');
    for (const part of row.lots) lines.push('  '+part.lot+' · '+part.issued+' g');
  }
  lines.push('','演示记录');
  for (const step of summary.completed) lines.push(step.title+' · '+step.at,step.explanation);
  return lines.join('\n')+'\n';
}

export function actionLog(work) {
  return work.history.map(event => {
    if (event.kind === 'issue') {
      const row = work.allocation.find(item => item.lot===event.lot);
      return {...event,label:'领料 '+title(row.food)+' · '+row.grams+' g'};
    }
    if (event.kind === 'step') return {...event,label:'完成 '+planLesson(work.plan,event.step).title};
    if (event.kind === 'propose') {
      const seat = event.seat === 'folds' ? '面点席' : '冷盘席';
      return {...event,label:'登记'+seat+'分席提案'};
    }
    const labels = {plan:'调整准备稿',reserve:'锁定备料',cancel:'取消准备',finish:'签发课后记录',
      joint:'拼堂合案确认'};
    return {...event,label:labels[event.kind]};
  });
}
