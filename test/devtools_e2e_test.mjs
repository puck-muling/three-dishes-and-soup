/**
 * 微信开发者工具真机级模拟器全流程自动化集成测试
 * 前提：本地已打开微信开发者工具并加载本项目，且 wechatide CLI 已授权可用
 */
import assert from 'assert/strict';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT = path.resolve(__dirname, '..');
const CLIENT = 'Antigravity';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runIde(args, { allowEmpty = false } = {}) {
  const stdout = execFileSync('wechatide', ['-c', CLIENT, ...args], {
    cwd: PROJECT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  });
  const jsonStart = stdout.indexOf('{');
  assert(jsonStart >= 0, `wechatide ${args[0]} 未返回 JSON: ${stdout}`);
  const parsed = JSON.parse(stdout.slice(jsonStart));
  assert.equal(parsed.ok, true, `wechatide ${args[0]} 调用失败: ${stdout}`);
  if (!allowEmpty) {
    assert(parsed.result !== undefined, `wechatide ${args[0]} 缺少 result`);
  }
  return parsed.result;
}

async function openPage(page, { scene = 1001, query = '' } = {}) {
  const args = ['simulator_open_page', '--project', PROJECT, '--page', page, '--scene', String(scene)];
  if (query) args.push('--query', query);
  const res = runIde(args);
  await sleep(1600);
  return res;
}

function evaluate(fnSource) {
  const res = runIde(['automation_evaluate', '--project', PROJECT, '--fn-source', fnSource]);
  return res?.result?.result;
}

function tap(selector) {
  return runIde(['automation_element_action', '--project', PROJECT, '--action', 'tap', '--selector', selector]);
}

function inputText(selector, value) {
  return runIde(['automation_element_action', '--project', PROJECT, '--action', 'input', '--selector', selector, '--value', value]);
}

const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT, 'package.json'), 'utf8'));
const expectedVersion = pkg.version;

console.log('===============================================================');
console.log(`🧪 启动微信开发者工具全流程自动化 E2E 测试 (V${expectedVersion})`);
console.log('===============================================================\n');

// 1. IDE 登录态、云环境与 WXML/WXSS 全量编译检查
console.log('【阶段 1】检查 IDE 状态、云函数部署与全量 WXML/WXSS 编译');
const ideStatus = runIde(['check_wechatide_status']);
assert.equal(ideStatus.loginExpired, false, '微信开发者工具登录态不得过期');

const cloudEnvs = runIde(['cloud_env_list', '--project', PROJECT]);
assert(cloudEnvs.list.includes('cloudbase-d8gsg70x9e12e0074'), '必须包含目标云环境');
const cloudFns = runIde(['cloud_fn_list', '--project', PROJECT, '--env', 'cloudbase-d8gsg70x9e12e0074']);
for (const fn of ['customDish', 'familyManage', 'upsertMeal', 'userAuth']) {
  assert(cloudFns.list.includes(fn), `云函数 ${fn} 必须已部署`);
}

const wxmlFiles = [
  'pages/index/index.wxml',
  'pages/dishes/index.wxml',
  'pages/dishes/custom-add/index.wxml',
  'pages/history/index.wxml',
  'pages/mine/index.wxml',
  'pages/menu/result/index.wxml',
  'pages/menu/shopping/index.wxml',
  'pages/cook/view/index.wxml'
];
for (const wxml of wxmlFiles) {
  const compiled = runIde(['compile_wxml', '--project', PROJECT, '--file-path', wxml]);
  assert.equal(compiled.success, true, `${wxml} 编译必须成功`);
}
for (const wxss of ['app.wxss', ...wxmlFiles.map((w) => w.replace(/\.wxml$/, '.wxss'))]) {
  const compiled = runIde(['compile_wxss', '--project', PROJECT, '--file-path', wxss]);
  assert.equal(compiled.success, true, `${wxss} 样式编译必须成功`);
}
console.log('✅ 阶段 1 通过: IDE 在线、4 个云函数齐备、全部 WXML/WXSS 编译通过！\n');

// 2. 刷新模拟器，核验版本号与分享封面解码加载
console.log('【阶段 2】刷新模拟器，检验版本号及本地/DevTools HTTPS 分享封面加载');
runIde(['simulator_refresh', '--project', PROJECT]);
await sleep(2000);
await openPage('pages/mine/index');
const mineVersion = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  const msg = p.onShareAppMessage({ from: "menu" });
  const tl = p.onShareTimeline();
  return {
    version: p.data.version,
    familyName: p.data.family ? p.data.family.name : null,
    inviteCode: p.data.family ? p.data.family.inviteCode : null,
    msg,
    tl
  };
}`);
assert.equal(mineVersion.version, expectedVersion, `我的页面展示版本号应为 ${expectedVersion}`);
assert(mineVersion.msg.imageUrl.startsWith('https://raw.githubusercontent.com/'), 'DevTools 朋友分享封面应为稳定 HTTPS');
assert(mineVersion.tl.imageUrl.startsWith('https://raw.githubusercontent.com/'), 'DevTools 朋友圈分享封面应为稳定 HTTPS');
if (mineVersion.familyName) {
  assert(!mineVersion.msg.title.includes(mineVersion.familyName) && !mineVersion.msg.path.includes(mineVersion.familyName));
}
if (mineVersion.inviteCode) {
  assert(!mineVersion.msg.title.includes(String(mineVersion.inviteCode)) && !mineVersion.msg.path.includes(String(mineVersion.inviteCode)));
}

const imgCheck = evaluate(`async function() {
  const urls = [
    "/assets/icons/share_brand_cover.jpg",
    "/assets/icons/share_brand_square.jpg",
    "https://raw.githubusercontent.com/puck-muling/three-dishes-and-soup/main/docs/avatar/avatar_option_pot.jpg",
    "https://raw.githubusercontent.com/puck-muling/three-dishes-and-soup/main/miniprogram/assets/dishes/dish_010.jpg",
    "https://raw.githubusercontent.com/puck-muling/three-dishes-and-soup/main/miniprogram/assets/dishes/dish_073.jpg"
  ];
  const check = (src) => new Promise((resolve) => {
    const t = setTimeout(() => resolve({ src, ok: false, error: "timeout" }), 8000);
    wx.getImageInfo({
      src,
      success: (r) => { clearTimeout(t); resolve({ src, ok: true, width: r.width, height: r.height }); },
      fail: (e) => { clearTimeout(t); resolve({ src, ok: false, error: e && e.errMsg || String(e) }); }
    });
  });
  return await Promise.all(urls.map(check));
}`);
for (const item of imgCheck) {
  assert.equal(item.ok, true, `分享资源加载失败: ${item.src} -> ${item.error}`);
}
console.log('✅ 阶段 2 通过: 运行时版本号一致、防口令泄露、5 类分享图片均 100% 加载成功！\n');

// 3. 首页选模式/调味 -> 生成菜单 -> 锁定/自选换菜/重随保锁交互
console.log('【阶段 3】执行首页 -> 菜单结果交互全流程 E2E (不污染云端历史)');
await openPage('pages/index/index');
tap('.mode-card[data-mode="routine_2_1"]');
tap('.flavor-capsule[data-flavor="classic_spicy"]');
const indexState = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return { currentMode: p.data.currentMode, selectedFlavor: p.data.selectedFlavor };
}`);
assert.equal(indexState.currentMode, 'routine_2_1');
assert.equal(indexState.selectedFlavor, 'classic_spicy');

tap('.mode-card[data-mode="hearty_3_1"]');
tap('.main-roll-btn');
await sleep(2000);

const initialResult = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return {
    route: p.route,
    slotCount: p.data.menu.slots.length,
    slot0: p.data.menu.slots[0].dish.name
  };
}`);
assert.equal(initialResult.route, 'pages/menu/result/index');
assert.equal(initialResult.slotCount, 4);

tap('.action-btn[data-index="0"]');
tap('.btn-custom[data-index="1"]');
await sleep(500);
const modalState = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return { showModal: p.data.showModal, count: p.data.candidateDishes.length };
}`);
assert.equal(modalState.showModal, true);
assert(modalState.count > 0);

tap('.library-item');
await sleep(500);
tap('.btn-reroll');
await sleep(700);
const afterReroll = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return {
    slot0Name: p.data.menu.slots[0].dish.name,
    slot0Locked: p.data.menu.slots[0].isLocked,
    slot1Locked: p.data.menu.slots[1].isLocked,
    copyQuery: p.buildCopyUrlPayload().query,
    shareMsg: p.onShareAppMessage({ from: "menu" }),
    shareTl: p.onShareTimeline()
  };
}`);
assert.equal(afterReroll.slot0Name, initialResult.slot0, '重新搭配必须保留已锁定菜品');
assert.equal(afterReroll.slot0Locked, true);
assert.equal(afterReroll.slot1Locked, true);
assert(afterReroll.copyQuery.startsWith('data='));
assert(afterReroll.shareMsg.imageUrl.startsWith('https://raw.githubusercontent.com/'));
assert(afterReroll.shareTl.query.startsWith('data='));
console.log('✅ 阶段 3 通过: 模式/调味切换、排餐生成、锁定换菜与重随保锁全流程通过！\n');

// 4. 交付中心双备注 -> 大厨端还原与买菜打勾持久化
console.log('【阶段 4】执行交付中心备注透传 -> 大厨端还原与打勾持久化 E2E');
await openPage('pages/menu/shopping/index', { query: afterReroll.copyQuery });
tap('.quick-tag');
tap('.switch-tab[data-view="shopping"]');
await sleep(400);
tap('.quick-tag');
await sleep(400);
const shoppingCtx = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return {
    cookNotes: p.data.cookNotes,
    shoppingNotes: p.data.shoppingNotes,
    copyQuery: p.buildCopyUrlPayload().query,
    shareMsg: p.onShareAppMessage({ from: "button" }),
    shareTl: p.onShareTimeline()
  };
}`);
assert(shoppingCtx.cookNotes.length > 0, '点击快捷做饭叮嘱应生效');
assert(shoppingCtx.shoppingNotes.length > 0, '点击快捷买菜交代应生效');
assert(shoppingCtx.copyQuery.includes('%22cn%22') && shoppingCtx.copyQuery.includes('%22sn%22'));

await openPage('pages/cook/view/index', { query: shoppingCtx.copyQuery });
tap('.check-item[data-index="0"]');
await sleep(300);
tap('.cook-tab[data-tab="cook"]');
await sleep(300);
const cookState = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return {
    checkedCount: p.data.checkedCount,
    cookNotes: p.data.menu.cookNotes,
    shoppingNotes: p.data.menu.shoppingNotes,
    dishCount: p.data.dishes.length
  };
}`);
assert.equal(cookState.checkedCount, 1);
assert.equal(cookState.cookNotes, shoppingCtx.cookNotes);
assert.equal(cookState.shoppingNotes, shoppingCtx.shoppingNotes);
assert.equal(cookState.dishCount, 4);

await openPage('pages/cook/view/index', { query: shoppingCtx.copyQuery });
const persisted = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  const count = p.data.checkedCount;
  try { wx.removeStorageSync("cook_checklist_" + p.data.menu.id); } catch (e) {}
  return count;
}`);
assert.equal(persisted, 1, '大厨端打勾状态必须在二次打开后持久化还原');
console.log('✅ 阶段 4 通过: 双向备注透传、大厨看板还原与采购打勾持久化通过！\n');

// 5. 菜库搜索筛选 + 私房菜添加页口味高亮与安全拦截 + 历史/我的页校验
console.log('【阶段 5】执行菜库筛选搜索、私房菜页拦截、历史/我的页与单页模式校验');
await openPage('pages/dishes/index');
tap('.cat-tab[data-cat="staple_sauce"]');
await sleep(300);
const stapleCount = evaluate(`function() { return getCurrentPages().slice(-1)[0].data.filteredDishes.length; }`);
assert.equal(stapleCount, 14);
tap('.cat-tab[data-cat="all"]');
inputText('.search-input', '牛肉');
await sleep(300);
const searchCount = evaluate(`function() { return getCurrentPages().slice(-1)[0].data.filteredDishes.length; }`);
assert(searchCount >= 5);

tap('.btn-add-custom-trigger');
await sleep(1000);
inputText('.input-name', '测试违禁菜');
await sleep(300);
const customAddState = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  p.handleSubmit();
  return {
    route: p.route,
    selectedTasteMap: p.data.selectedTasteMap,
    submitting: p.data.submitting
  };
}`);
assert.equal(customAddState.route, 'pages/dishes/custom-add/index');
assert.equal(customAddState.selectedTasteMap['家常'], true);
assert.equal(customAddState.submitting, false, '敏感词菜名应在前端拦截不入云');

for (const singlePage of [
  { page: 'pages/index/index', query: '' },
  { page: 'pages/dishes/index', query: '' },
  { page: 'pages/dishes/custom-add/index', query: '' },
  { page: 'pages/menu/result/index', query: afterReroll.copyQuery },
  { page: 'pages/menu/shopping/index', query: shoppingCtx.copyQuery },
  { page: 'pages/cook/view/index', query: shoppingCtx.copyQuery }
]) {
  await openPage(singlePage.page, { scene: 1154, query: singlePage.query });
  const isSingle = evaluate(`function() { return getCurrentPages().slice(-1)[0].data.isSinglePage; }`);
  assert.equal(isSingle, true, `${singlePage.page} scene=1154 必须开启 isSinglePage`);
}

await openPage('pages/menu/shopping/index', { query: shoppingCtx.copyQuery });
evaluate(`function() { wx.switchTab({ url: "/pages/mine/index" }); return true; }`);
await sleep(1500);
const afterSwitch = evaluate(`function() {
  const p = getCurrentPages().slice(-1)[0];
  return { route: p.route, spicyLevel: p.data.preferences.spicyLevel };
}`);
assert.equal(afterSwitch.route, 'pages/mine/index');
const origSpicy = afterSwitch.spicyLevel;
const tempSpicy = origSpicy === 2 ? 1 : 2;
tap(`.spicy-pill[data-level="${tempSpicy}"]`);
await sleep(300);
const toggledSpicy = evaluate(`function() { return getCurrentPages().slice(-1)[0].data.preferences.spicyLevel; }`);
assert.equal(toggledSpicy, tempSpicy);
tap(`.spicy-pill[data-level="${origSpicy}"]`);
await sleep(300);

await openPage('pages/index/index');
const consoleErrs = runIde(['get_simulator_console', '--project', PROJECT, '--command', 'grep -i error'], { allowEmpty: true });
assert.equal(String(consoleErrs || '').trim(), '', `模拟器控制台不得有 error: ${consoleErrs}`);
const netErrs = runIde(['get_simulator_network', '--project', PROJECT, '--command', "grep -E '403|404|500|502|503|fail'"], { allowEmpty: true });
assert.equal(String(netErrs || '').trim(), '', `模拟器网络日志不得有失败请求: ${netErrs}`);

console.log('✅ 阶段 5 通过: 全 8 页、单页模式、跨页隔离、控制台与网络零报错全部通过！\n');
console.log('===============================================================');
console.log(`🎉 微信开发者工具全流程自动化 E2E 测试 (V${expectedVersion}) 100% 通过！`);
console.log('===============================================================');
