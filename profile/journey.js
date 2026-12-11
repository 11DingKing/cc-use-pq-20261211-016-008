import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page, logger, origin, model) {
  const select = selector => page.locator(selector);
  const click = selector => select(selector).click();
  const see = selector => select(selector).waitFor({state: 'visible'});
  async function text(selector, expected) {
    await page.waitForFunction(({selector, expected}) =>
      document.querySelector(selector)?.textContent.includes(expected), {selector, expected});
  }
  async function view(name, marker, phase) {
    if (phase) logger.boundary(phase);
    await click('[data-view="' + name + '"]');
    await see(marker);
  }
  async function operation(selector, revision, group='morning') {
    await click(selector);
    await text('#notice', '办理完成。');
    assert.equal(model.group(group).revision, revision);
  }
  await page.goto(origin);
  await see('[data-group="morning"]');
  await page.waitForLoadState('networkidle');
  const initial = await logger.metrics();

  logger.boundary('preparation');
  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await select('[name="count"]').fill('4');
  assert.equal(await select('[data-reserve]').isDisabled(), true);

  logger.boundary('forecast');
  await click('[data-forecast]');
  await see('[data-forecast-ready="true"]');
  assert.equal(model.group('morning').revision, 0);
  await operation('[data-save]', 1);
  await text('[data-prep-version]', '1');
  await operation('[data-reserve]', 2);
  await text('[data-prep-version]', '2');
  assert.deepEqual(model.group('morning').allocation.filter(item => item.food === 'flour').map(item => [item.lot, item.grams]),
    [['F-A', 280], ['F-B', 40]]);
  const locked = model.group('morning');

  logger.boundary('competing-plan');
  await click('[data-group="family"]');
  await see('[data-prep="family"]');
  await select('[name="count"]').fill('10');
  await click('[data-forecast]');
  await see('[data-forecast-ready="false"]');
  await operation('[data-save]', 1, 'family');
  await text('[data-prep-version]', '1');
  assert.equal(await select('[data-reserve]').isDisabled(), true);
  assert.deepEqual(model.group('morning'), locked);
  assert.equal(model.group('family').state, 'draft');
  await select('[name="menu"]').selectOption('cold');
  await select('[name="count"]').fill('8');
  await operation('[data-save]', 2, 'family');
  await operation('[data-reserve]', 3, 'family');
  assert.equal(model.group('family').state, 'reserved');
  assert.equal(model.supply().find(row => row.id === 'greens').held, 560);

  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  logger.boundary('joint');
  await click('[data-joint-open]');
  await see('[data-joint="morning"]');
  const seatSet = async (seat, menu, count) => {
    await select('[data-seat-menu="' + seat + '"]').selectOption(menu);
    await select('[data-seat-count="' + seat + '"]').fill(String(count));
    await select('[data-seat-label="' + seat + '"]').fill('拼堂小组');
    await click('[data-seat="' + seat + '"]');
    await page.waitForFunction(selector =>
      document.querySelector(selector)?.textContent.includes('更新'), '[data-seat="' + seat + '"]');
  };
  await seatSet('folds', 'folds', 4);
  await seatSet('cold', 'folds', 6);
  await see('[data-disagreement="same_menu"]');
  const afterSeats = model.group('morning');
  assert.equal(afterSeats.state, 'reserved');
  assert.deepEqual(afterSeats.allocation, locked.allocation);
  assert.equal(afterSeats.revision, 4);
  const mismatch = model.joint('morning', {});
  assert.equal(mismatch.problem.code, 'seat_disagreement');
  assert.equal(mismatch.problem.facts.reason, 'same_menu');
  await seatSet('cold', 'cold', 6);
  await see('[data-disagreement="count_mismatch"]');
  assert.equal(model.joint('morning', {}).problem.facts.reason, 'count_mismatch');
  assert.deepEqual(model.group('morning').allocation, locked.allocation);
  await select('[data-unified-count]').fill('9');
  await select('[data-joint-menu="a"]').selectOption('folds');
  await select('[data-joint-menu="b"]').selectOption('cold');
  await click('[data-joint-check]');
  await see('[data-joint-ready="false"]');
  const shortage = model.joint('morning', {menus:'folds,cold',count:9});
  assert.equal(shortage.shortages.find(row => row.food === 'greens').missing, 10);
  const gapBefore = model.group('morning');
  const supplyBefore = model.supply();
  await click('[data-joint-confirm]');
  await text('[data-joint-message]', '合并备料不足');
  assert.deepEqual(model.group('morning'), gapBefore);
  assert.deepEqual(model.supply(), supplyBefore);
  await select('[data-unified-count]').fill('4');
  await click('[data-joint-check]');
  await see('[data-joint-ready="true"]');
  await text('[data-merged="greens"]', '每人 90 g');
  const merged = model.joint('morning', {menus:'folds,cold',count:4});
  assert.equal(merged.rows.find(row => row.food === 'greens').missing, 0);
  await click('[data-joint-confirm]');
  await see('[data-joint-confirmed]');
  assert.equal(model.group('morning').revision, 6);
  await page.getByText('双菜拼堂 · 4 人').waitFor();
  const original = model.group('morning');
  assert.equal(original.plan.steps.length, 6);
  logger.boundary('joint-check');
  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]', 'stages');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await text('[data-step-status="mix"]', '待领取食材');
  await text('[data-step-status="identify"]', '待领取食材');
  logger.boundary('explanation');
  await click('[data-lesson="mix"]');
  await see('[data-explanation="mix"]');
  await page.getByRole('button', {name:'查看英文'}).click();
  await page.getByText('Compare the labelled quantities.').waitFor();
  await page.getByRole('button', {name:'收起讲解'}).click();

  await view('materials', '[data-materials]', 'materials');
  const issueUrl = origin + '/api/group/morning/issue';
  let intercepted = 0;
  await page.route(issueUrl, async route => {
    if (intercepted++) return route.continue();
    const reply = await route.fetch();
    assert.equal(reply.status(), 201);
    await route.abort('failed');
  });
  await click('[data-issue="F-A"]');
  await text('#notice', '办理回执暂未收到。');
  assert.equal(model.group('morning').revision, 7);
  await page.getByRole('button', {name:'重新确认'}).click();
  await text('#notice', '已取回原办理结果。');
  await page.unroute(issueUrl);
  assert.equal(model.group('morning').history.filter(event => event.kind === 'issue').length, 1);
  assert.equal(model.group('morning').revision, 7);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="F-B"]', 8);
  await operation('[data-issue="W-A"]', 9);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), false);
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await operation('[data-step="mix"]', 10);
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="O-A"]', 11);
  await operation('[data-issue="T-B"]', 12);
  await operation('[data-issue="V-B"]', 13);
  await operation('[data-issue="J-A"]', 14);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  assert.equal(await select('[data-step="identify"]').isDisabled(), true);
  await text('[data-step-status="fold"]', '待领取食材');
  await text('[data-step-status="identify"]', '待领取食材');
  await view('materials', '[data-materials]');
  await operation('[data-issue="G-A"]', 15);
  await operation('[data-issue="G-B"]', 16);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="fold"]').isDisabled(), false);
  assert.equal(await select('[data-step="identify"]').isDisabled(), false);
  await operation('[data-step="fold"]', 17);
  await operation('[data-step="identify"]', 18);
  await operation('[data-step="tell"]', 19);
  await operation('[data-step="balance"]', 20);
  await operation('[data-step="caption"]', 21);
  logger.boundary('record');
  await operation('[data-finish]', 22);
  await see('[data-record="morning"]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', {name:'下载课后记录'}).click(),
  ]);
  const slip = await readFile(await download.path(), 'utf8');
  assert.ok(slip.includes('面团折叠示范'));
  assert.ok(slip.includes('豆腐拌料示范'));
  assert.ok(slip.includes('F-A · 280 g'));
  assert.ok(slip.includes('F-B · 40 g'));
  assert.ok(slip.includes('G-A · 160 g'));
  assert.ok(slip.includes('G-B · 200 g'));
  const greens = original.allocation.filter(row => row.food === 'greens');
  assert.equal(greens.reduce((sum, row) => sum + row.grams, 0), 360);
  assert.equal(new Set(greens.map(row => row.lot)).size, greens.length);
  for (const step of original.plan.steps) assert.ok(slip.includes(step.title), step.id);

  await view('history', '[data-history]', 'history');
  await page.getByText('领料 面粉 · 280 g').waitFor();
  await page.getByText('拼堂合案确认').waitFor();
  logger.boundary('pantry');
  await click('#pantry');
  await see('[data-pantry]');
  logger.boundary('stock-detail');
  await click('[data-food-detail="flour"]');
  await see('[data-food="flour"]');
  const flour = model.supply().find(row => row.id === 'flour');
  assert.deepEqual([flour.held, flour.issued, flour.free], [0, 320, 660]);

  logger.boundary('records-index');
  await click('#records');
  await click('[data-record-link="morning"]');
  await see('[data-record="morning"]');
  await page.waitForLoadState('networkidle');
  const end = await logger.metrics();
  return {
    requests: logger.rows(),
    initial,
    end,
    result: {
      group: model.group('morning'),
      record: model.record('morning'),
      slip,
      supply: model.supply(),
      competitor: model.group('family'),
      history: model.history('morning'),
    },
  };
}
