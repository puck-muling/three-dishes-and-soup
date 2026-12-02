/**
 * 微信小程序全页面分享能力（转发给朋友 / 分享到朋友圈 / 复制链接）、
 * 单页模式兼容性与隐私边界专项测试
 */
import assert from 'assert/strict';
import fs from 'fs';
import path from 'path';
import module from 'module';

console.log('===============================================================');
console.log('📲 启动微信小程序全页面分享、复制链接与单页模式回归测试');
console.log('===============================================================\n');

const storage = new Map();
const registeredPages = {};
let registeredApp = null;
let currentPageName = '';
let showShareMenuCalls = [];
let activeCopyUrlHandler = null;
let offCopyUrlCount = 0;
let cloudCallHistory = [];
let mockScene = 1001;
let throwOnShowShareMenu = false;
let failMenusOnce = false;
let clipboardCalls = [];

global.wx = {
  getStorageSync: (key) => storage.get(key) || null,
  setStorageSync: (key, val) => storage.set(key, JSON.parse(JSON.stringify(val))),
  removeStorageSync: (key) => storage.delete(key),
  clearStorageSync: () => storage.clear(),
  showLoading: () => {},
  hideLoading: () => {},
  showToast: () => {},
  showModal: ({ success }) => success && success({ confirm: true }),
  vibrateShort: () => {},
  setClipboardData: ({ data, success }) => {
    clipboardCalls.push(data);
    if (success) success({ errMsg: 'setClipboardData:ok' });
  },
  navigateTo: () => {},
  navigateBack: () => {},
  getEnterOptionsSync: () => ({ scene: mockScene }),
  getLaunchOptionsSync: () => ({ scene: mockScene }),
  showShareMenu: (opts) => {
    if (throwOnShowShareMenu) {
      throw new Error('simulated showShareMenu error');
    }
    showShareMenuCalls.push(opts);
    if (failMenusOnce && opts?.menus) {
      failMenusOnce = false;
      opts.fail && opts.fail({ errMsg: 'showShareMenu:fail menus not supported' });
    }
  },
  onCopyUrl: (fn) => {
    activeCopyUrlHandler = fn;
  },
  offCopyUrl: () => {
    activeCopyUrlHandler = null;
    offCopyUrlCount++;
  },
  cloud: {
    init: () => {},
    callFunction: async ({ name, data }) => {
      cloudCallHistory.push({ name, data });
      return { result: { success: false, errMsg: 'mock cloud unavailable' } };
    }
  }
};

const appInstance = {
  globalData: {
    currentMenu: null,
    version: '2.13'
  }
};
global.getApp = () => appInstance;
global.App = (opts) => {
  registeredApp = opts;
};
global.Page = (options) => {
  registeredPages[currentPageName] = options;
};

function instantiatePage(name) {
  const def = registeredPages[name];
  assert(def, `页面 ${name} 必须调用 Page() 注册`);
  return {
    data: JSON.parse(JSON.stringify(def.data || {})),
    setData(newData, cb) {
      Object.assign(this.data, newData);
      if (typeof cb === 'function') cb();
    },
    ...def
  };
}

const appJson = JSON.parse(fs.readFileSync(path.resolve('miniprogram/app.json'), 'utf-8'));
const allPages = appJson.pages;
assert(Array.isArray(allPages) && allPages.length === 8, 'app.json 应声明全部 8 个页面');

// 1. 静态源码与 TS/JS 同步检查
const appTs = fs.readFileSync(path.resolve('miniprogram/app.ts'), 'utf-8');
const appJs = fs.readFileSync(path.resolve('miniprogram/app.js'), 'utf-8');
assert(!appTs.includes('hideShareMenu') && !appJs.includes('hideShareMenu'), 'app.ts/app.js 不得调用 hideShareMenu');

const allTsFiles = [];
function collectTs(dir) {
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    if (fs.statSync(full).isDirectory()) collectTs(full);
    else if (full.endsWith('.ts') && !full.endsWith('.d.ts')) allTsFiles.push(full);
  }
}
collectTs(path.resolve('miniprogram'));
for (const tsFile of allTsFiles) {
  const src = fs.readFileSync(tsFile, 'utf-8');
  module.stripTypeScriptTypes(src, { mode: 'strip' });
  const jsFile = tsFile.replace(/\.ts$/, '.js');
  assert(fs.existsSync(jsFile), `TS 编译产物缺失: ${jsFile}`);
}

for (const pagePath of allPages) {
  const tsPath = path.resolve('miniprogram', `${pagePath}.ts`);
  const jsPath = path.resolve('miniprogram', `${pagePath}.js`);
  const tsSrc = fs.readFileSync(tsPath, 'utf-8');
  const jsSrc = fs.readFileSync(jsPath, 'utf-8');
  assert(!tsSrc.includes('hideShareMenu') && !jsSrc.includes('hideShareMenu'), `${pagePath} 不得调用 hideShareMenu`);
  assert(tsSrc.includes('onShareAppMessage') && jsSrc.includes('onShareAppMessage'), `${pagePath} TS/JS 均必须声明 onShareAppMessage`);
  assert(tsSrc.includes('onShareTimeline') && jsSrc.includes('onShareTimeline'), `${pagePath} TS/JS 均必须声明 onShareTimeline`);
  assert(tsSrc.includes('onShow') && jsSrc.includes('onShow'), `${pagePath} TS/JS 均必须声明 onShow 激活分享菜单`);
}
console.log(`✅ 阶段 1: 全部 ${allPages.length} 个页面源码/编译产物/TS语法剥离检查均通过`);

// 2. shareService 与 wx.showShareMenu / wx.onCopyUrl 场景门禁测试
const {
  enablePageShareMenu,
  pickSafeShareImage,
  pickSafeShareImageFromList,
  isSinglePageMode,
  clearPageCopyUrl,
  resolveShareImageUrl,
  getDefaultShareImageUrl,
  DEFAULT_SHARE_IMAGE_URL,
  DEFAULT_TIMELINE_IMAGE_URL,
  DEVTOOLS_SHARE_BRAND_HTTPS_URL,
  DEVTOOLS_MINIPROGRAM_ASSET_BASE
} = await import('../miniprogram/services/shareService.js');
const { shoppingListService } = await import('../miniprogram/services/shoppingListService.js');
const { dataProvider } = await import('../miniprogram/services/dataProvider.js');
const { menuRecommendationEngine } = await import('../miniprogram/services/menuRecommendation.js');
const { preferenceService } = await import('../miniprogram/services/preferenceService.js');

showShareMenuCalls = [];
mockScene = 1001;
assert.equal(isSinglePageMode(), false);
enablePageShareMenu();
assert.equal(showShareMenuCalls.length, 1, '普通场景应调用一次 wx.showShareMenu');
assert.deepEqual(showShareMenuCalls[0].menus, ['shareAppMessage', 'shareTimeline'], '必须同时开启转发给朋友与分享到朋友圈');
assert.equal(typeof showShareMenuCalls[0].fail, 'function', 'wx.showShareMenu 必须提供 fail 回调');

// 低版本不支持 menus 参数时自动回退标准 showShareMenu
showShareMenuCalls = [];
failMenusOnce = true;
enablePageShareMenu();
assert.equal(showShareMenuCalls.length, 2, 'menus 参数失败时应自动回退标准 showShareMenu');
assert.equal(showShareMenuCalls[1].menus, undefined);

// 朋友圈单页模式 (scene === 1154) 禁止调用 wx.showShareMenu 与 wx.onCopyUrl
showShareMenuCalls = [];
activeCopyUrlHandler = null;
mockScene = 1154;
assert.equal(isSinglePageMode(), true);
enablePageShareMenu({ copyUrlHandler: () => ({ query: 'data=abc' }) });
assert.equal(showShareMenuCalls.length, 0, '朋友圈单页模式 (scene=1154) 不得调用 wx.showShareMenu');
assert.equal(activeCopyUrlHandler, null, '朋友圈单页模式 (scene=1154) 不得注册 wx.onCopyUrl');

// 异常兜底：showShareMenu 抛错时不崩溃
mockScene = 1001;
throwOnShowShareMenu = true;
enablePageShareMenu();
throwOnShowShareMenu = false;

assert.equal(pickSafeShareImage('/assets/dishes/dish_001.jpg'), '/assets/dishes/dish_001.jpg');
assert.equal(pickSafeShareImage('data:image/svg+xml;charset=utf-8,xxx'), DEFAULT_SHARE_IMAGE_URL);
assert.equal(pickSafeShareImage('https://cdn.jsdelivr.net/foo.webp'), DEFAULT_SHARE_IMAGE_URL);
assert.equal(pickSafeShareImage(undefined), DEFAULT_SHARE_IMAGE_URL);
assert.equal(pickSafeShareImage(undefined, true), DEFAULT_TIMELINE_IMAGE_URL);
assert.equal(
  pickSafeShareImageFromList(['https://cdn.jsdelivr.net/foo.webp', 'data:image/svg+xml,bar', '/assets/dishes/dish_027.jpg']),
  '/assets/dishes/dish_027.jpg',
  '前序菜品降级 CDN/SVG 时，应顺延挑选同桌其余有效本地菜品图作为分享封面'
);
const prevGetSystemInfoSync = globalThis.wx?.getSystemInfoSync;
try {
  globalThis.wx.getSystemInfoSync = () => ({ platform: 'devtools' });
  assert.equal(getDefaultShareImageUrl(), DEVTOOLS_SHARE_BRAND_HTTPS_URL, 'DevTools 模拟器朋友分享应映射到可加载的品牌 HTTPS 图标');
  assert.equal(getDefaultShareImageUrl(true), DEVTOOLS_SHARE_BRAND_HTTPS_URL, 'DevTools 模拟器朋友圈分享应映射到可加载的品牌 HTTPS 图标');
  assert.equal(resolveShareImageUrl(DEFAULT_SHARE_IMAGE_URL), DEVTOOLS_SHARE_BRAND_HTTPS_URL);
  assert.equal(resolveShareImageUrl(DEFAULT_TIMELINE_IMAGE_URL), DEVTOOLS_SHARE_BRAND_HTTPS_URL);
  assert.equal(
    pickSafeShareImage('/assets/dishes/dish_027.jpg'),
    `${DEVTOOLS_MINIPROGRAM_ASSET_BASE}/assets/dishes/dish_027.jpg`,
    'DevTools 模拟器下本地菜品图应映射到 HTTPS 基址避免 __pageframe__ 404'
  );
} finally {
  globalThis.wx.getSystemInfoSync = prevGetSystemInfoSync;
}
assert.equal(pickSafeShareImage('/assets/dishes/dish_027.jpg'), '/assets/dishes/dish_027.jpg', '真机平台应恢复使用本地零延迟包内资源路径');
assert.equal(getDefaultShareImageUrl(), DEFAULT_SHARE_IMAGE_URL, '真机平台应使用本地 5:4 品牌封面图');
clearPageCopyUrl();
console.log('✅ 阶段 2: shareService 场景门禁、低版本降级、单页模式隔离与分享封面过滤验证通过');

// 3. 加载 App 与全部 8 个页面，校验分享与复制链接契约
await import('../miniprogram/app.js');
assert(registeredApp && typeof registeredApp.onLaunch === 'function');
cloudCallHistory = [];
mockScene = 1154;
registeredApp.onLaunch({ scene: 1154 });
assert.equal(cloudCallHistory.length, 0, '单页模式启动 app.onLaunch 不得调用登录态相关云函数');
mockScene = 1001;

for (const pagePath of allPages) {
  currentPageName = pagePath;
  await import(`../miniprogram/${pagePath}.js`);
}

const sampleMenu = menuRecommendationEngine.generateMenu({
  mode: 'hearty_3_1',
  currentMonth: 12,
  preferences: preferenceService.getPreferences(),
  history: [],
  allDishes: dataProvider.getAllDishes(),
  portionScale: 1.8,
  targetDateDay: 'tomorrow'
});
sampleMenu.cookNotes = '100%瘦肉少放盐';
sampleMenu.shoppingNotes = '挑50%以上红熟番茄';
appInstance.globalData.currentMenu = sampleMenu;

for (const pagePath of allPages) {
  const page = instantiatePage(pagePath);
  showShareMenuCalls = [];
  if (typeof page.onLoad === 'function') page.onLoad();
  if (typeof page.onShow === 'function') page.onShow();
  assert(showShareMenuCalls.length >= 1, `${pagePath} 进入页面时应激活分享菜单`);

  assert.equal(typeof page.onShareAppMessage, 'function', `${pagePath} 必须实现 onShareAppMessage`);
  assert.equal(typeof page.onShareTimeline, 'function', `${pagePath} 必须实现 onShareTimeline`);

  const msgRes = page.onShareAppMessage({ from: 'menu' });
  assert(msgRes && typeof msgRes.title === 'string' && msgRes.title.trim().length > 0, `${pagePath} onShareAppMessage.title 不得为空`);
  assert(typeof msgRes.path === 'string' && msgRes.path.startsWith('/pages/'), `${pagePath} onShareAppMessage.path 必须以 /pages/ 开头`);
  const targetRoute = msgRes.path.split('?')[0].replace(/^\//, '');
  assert(allPages.includes(targetRoute), `${pagePath} 分享跳转路由必须存在于 app.json: ${targetRoute}`);
  assert(msgRes.imageUrl && msgRes.imageUrl.startsWith('/assets/') && /\.(jpg|jpeg|png)$/i.test(msgRes.imageUrl), `${pagePath} onShareAppMessage.imageUrl 必须为有效静态资源: ${msgRes.imageUrl}`);
  const absMsgImg = path.resolve('miniprogram', msgRes.imageUrl.replace(/^\//, ''));
  assert(fs.existsSync(absMsgImg), `${pagePath} onShareAppMessage.imageUrl 文件不存在: ${absMsgImg}`);

  const timelineRes = page.onShareTimeline();
  assert(timelineRes && typeof timelineRes.title === 'string' && timelineRes.title.trim().length > 0, `${pagePath} onShareTimeline.title 不得为空`);
  assert(typeof timelineRes.query === 'string' && !timelineRes.query.startsWith('?'), `${pagePath} onShareTimeline.query 必须为不含 ? 的字符串`);
  assert(timelineRes.imageUrl && timelineRes.imageUrl.startsWith('/assets/') && /\.(jpg|jpeg|png)$/i.test(timelineRes.imageUrl), `${pagePath} onShareTimeline.imageUrl 格式非法: ${timelineRes.imageUrl}`);
  const absImg = path.resolve('miniprogram', timelineRes.imageUrl.replace(/^\//, ''));
  assert(fs.existsSync(absImg), `${pagePath} onShareTimeline.imageUrl 文件不存在: ${absImg}`);

  if (typeof page.onHide === 'function') page.onHide();
  if (typeof page.onUnload === 'function') page.onUnload();
}
console.log('✅ 阶段 3: 全部 8 个页面 onShareAppMessage & onShareTimeline 契约与静态封面校验通过');

// 4. 复制链接 (wx.onCopyUrl / wx.offCopyUrl) 专项验证
for (const menuPagePath of ['pages/menu/result/index', 'pages/menu/shopping/index', 'pages/cook/view/index']) {
  const mp = instantiatePage(menuPagePath);
  activeCopyUrlHandler = null;
  mp.onLoad();
  mp.onShow();
  assert.equal(typeof activeCopyUrlHandler, 'function', `${menuPagePath} 必须注册 wx.onCopyUrl`);
  const copyRes = activeCopyUrlHandler();
  assert(copyRes && typeof copyRes.query === 'string' && copyRes.query.startsWith('data='), `${menuPagePath} 复制链接必须携带 data= 菜单参数`);
  const copiedData = copyRes.query.slice('data='.length);
  const restoredFromCopy = shoppingListService.deserializeSharedMenu(copiedData, dataProvider.getAllDishes());
  assert(restoredFromCopy && restoredFromCopy.slots.length === sampleMenu.slots.length, `${menuPagePath} 复制链接参数必须能完整还原菜单`);

  mp.onHide();
  assert.equal(activeCopyUrlHandler, null, `${menuPagePath} onHide 必须调用 wx.offCopyUrl 清理`);

  // 切回 pages/mine/index 不得残留菜单复制参数
  const mineAfter = instantiatePage('pages/mine/index');
  mineAfter.onShow();
  assert.equal(activeCopyUrlHandler, null, '切到 pages/mine/index 时不得残留其他页面的 onCopyUrl 监听');
}
console.log('✅ 阶段 4: 「复制链接」wx.onCopyUrl 携带菜单参数与跨页隔离清理验证通过');

// 5. 隐私泄露防线测试（特别是截图中的 pages/mine/index 家庭口令页面）
const minePage = instantiatePage('pages/mine/index');
minePage.setData({
  family: {
    id: 'fam_test_pininiu',
    name: '皮妞妞',
    inviteCode: '263765',
    members: [{ openid: 'u1', nickName: '我', role: 'creator' }]
  }
});
const mineMsg = minePage.onShareAppMessage({ from: 'menu' });
const mineTimeline = minePage.onShareTimeline();
assert(!mineMsg.title.includes('263765') && !mineMsg.path.includes('263765'), 'pages/mine 转发给朋友不得泄露家庭邀请口令');
assert(!mineMsg.title.includes('皮妞妞') && !mineMsg.path.includes('皮妞妞'), 'pages/mine 转发给朋友不得泄露家庭名称');
assert.equal(mineMsg.imageUrl, DEFAULT_SHARE_IMAGE_URL, 'pages/mine 必须固定静态封面，防止微信自动截屏泄露屏幕上的邀请口令');
assert(!mineTimeline.title.includes('263765') && !mineTimeline.query.includes('263765'), 'pages/mine 分享朋友圈不得泄露家庭邀请口令');
assert.equal(mineTimeline.imageUrl, DEFAULT_TIMELINE_IMAGE_URL, 'pages/mine 朋友圈分享必须使用安全静态 1:1 品牌封面');
console.log('✅ 阶段 5: pages/mine 家庭口令防截屏与防路径泄露检验通过');

// 6. 鸡蛋/豆制品 SlotRole 修复、自定义菜水合、双层编码、超长备注预算裁剪与空菜单兜底测试
assert.doesNotThrow(() => shoppingListService.serializeMenuForShare(null));
assert.equal(shoppingListService.deserializeSharedMenu('', dataProvider.getAllDishes()), null);
assert.equal(shoppingListService.deserializeSharedMenu('{bad json', dataProvider.getAllDishes()), null);
assert.equal(
  shoppingListService.deserializeSharedMenu(encodeURIComponent(JSON.stringify({ id: 'empty', m: 'hearty_3_1', d: '明天', dishes: [] })), dataProvider.getAllDishes()),
  null,
  '空菜品列表分享数据应返回 null 触发安全兜底'
);

// 6A. 含 egg/tofu 菜品的菜单分享后在 result 与 cook/view 中的角色显示与换菜测试
const allDishes = dataProvider.getAllDishes();
const eggDish = allDishes.find(d => d.category === 'egg');
const mainDish = allDishes.find(d => d.category === 'main_meat');
const vegDish = allDishes.find(d => d.category === 'vegetable');
const customSoup = {
  id: 'custom_soup_999',
  name: '奶奶秘制山药排骨汤',
  category: 'soup',
  cookingMethod: 'boil_soup',
  taste: ['鲜美', '暖胃'],
  spicyLevel: 0,
  ingredients: [],
  mainIngredient: '排骨',
  bestMonths: [12],
  availableMonths: [12],
  regions: ['全国'],
  cookingTimeMinutes: 45,
  difficulty: 1,
  estimatedCostLevel: 2,
  recommendedForTwo: true,
  tags: ['私房菜'],
  enabled: true,
  isCustom: true
};
const mixedMenu = {
  id: 'menu_egg_custom',
  mode: 'hearty_3_1',
  date: '2026-12-01',
  targetDateDay: 'tomorrow',
  targetDateText: '明天 (12月2日)',
  month: 12,
  slots: [
    { slotIndex: 0, role: 'main_meat', dish: mainDish, isLocked: false },
    { slotIndex: 1, role: 'egg_or_tofu', dish: eggDish, isLocked: false },
    { slotIndex: 2, role: 'vegetable', dish: vegDish, isLocked: false },
    { slotIndex: 3, role: 'soup', dish: customSoup, isLocked: false }
  ],
  portionScale: 1.8,
  portionLabel: '两人午晚两餐',
  totalTimeMinutes: 60,
  cookNotes: '100%瘦肉少放盐',
  shoppingNotes: '挑50%以上红熟番茄',
  createdAt: Date.now()
};
const encodedMixed = shoppingListService.serializeMenuForShare(mixedMenu);
const restoredMixed = shoppingListService.deserializeSharedMenu(encodedMixed, allDishes);
assert.equal(restoredMixed.slots[1].role, 'egg_or_tofu', '蛋品/豆腐分享还原后的 slot.role 必须为 egg_or_tofu');
assert.equal(restoredMixed.slots[3].dish.thumbUrl, '/assets/dishes/default_soup.jpg', '自定义汤品应保留汤类默认高清封面');
assert.equal(restoredMixed.slots[3].dish.dishEmoji, '🍲', '自定义汤品应匹配汤类 Emoji');
assert.equal(restoredMixed.slots[3].dish.isCustom, true, '自定义菜应保留 isCustom 标记');

// 验证非 custom_ 前缀 ID 的自定义菜（如云端自选私房菜）分享序列化仍走 custom 分支
const cloudCustomDish = { ...customSoup, id: 'cloud_fam_dish_888', name: '云端私房番茄牛腩汤', isCustom: true };
const cloudCustomMenu = {
  ...mixedMenu,
  id: 'menu_cloud_custom',
  slots: [
    { slotIndex: 0, role: 'main_meat', dish: mainDish, isLocked: false },
    { slotIndex: 1, role: 'soup', dish: cloudCustomDish, isLocked: false }
  ]
};
const restoredCloudCustom = shoppingListService.deserializeSharedMenu(
  shoppingListService.serializeMenuForShare(cloudCustomMenu),
  allDishes
);
assert.equal(restoredCloudCustom.slots[1].dish.isCustom, true, '非 custom_ 前缀但 isCustom=true 的私房菜分享后必须保留 isCustom 标记');
assert.equal(restoredCloudCustom.slots[1].dish.dishEmoji, '🍲', '非 custom_ 前缀私房汤品应复用 pickEmojiForDish 匹配汤类 Emoji');

// 验证打开 result 页后对 egg 槽位点击「换一个」能真正换出新菜
const resultFromShare = instantiatePage('pages/menu/result/index');
resultFromShare.onLoad({ data: encodedMixed });
assert.equal(resultFromShare.data.roleNames[resultFromShare.data.menu.slots[1].role], '蛋品豆味', 'result 页必须显示蛋品豆味标签');
const beforeEggId = resultFromShare.data.menu.slots[1].dish.id;
resultFromShare.handleReplaceDish({ currentTarget: { dataset: { index: 1 } } });
const afterEggId = resultFromShare.data.menu.slots[1].dish.id;
assert.notEqual(afterEggId, beforeEggId, '对分享还原的蛋品/豆腐槽位点击换菜，必须成功替换出新菜');

// 验证 cook/view 页 roleName 显示正确
const cookFromShare = instantiatePage('pages/cook/view/index');
cookFromShare.onLoad({ data: encodedMixed });
assert.equal(cookFromShare.data.dishes[1].roleName, '蛋品豆味', 'cook/view 页必须显示蛋品豆味而非降级为特色菜');

// 6B. 含 % 特殊字符且已解码一次 / 双层编码的分享参数还原
const decodedOnceWithPercent = decodeURIComponent(encodedMixed);
const restoredFromDecoded = shoppingListService.deserializeSharedMenu(decodedOnceWithPercent, allDishes);
assert(restoredFromDecoded && restoredFromDecoded.slots.length === 4, '已解码且包含 % 字符的分享数据必须正确还原');
assert.equal(restoredFromDecoded.cookNotes, '100%瘦肉少放盐');

const doubleEncoded = encodeURIComponent(encodedMixed);
const restoredFromDouble = shoppingListService.deserializeSharedMenu(doubleEncoded, allDishes);
assert(restoredFromDouble && restoredFromDouble.slots.length === 4, '双层 URI 编码的分享数据也应安全还原');

// 6C. 超长自定义菜+备注长度预算保护
const bloatedMenu = {
  ...mixedMenu,
  slots: [0, 1, 2, 3].map(idx => ({
    slotIndex: idx,
    role: 'secondary_meat',
    isLocked: false,
    dish: {
      ...customSoup,
      id: `custom_bloated_${idx}`,
      name: `超长定制私房秘制大菜名称号第${idx + 1}号精选风味`,
      taste: ['家常鲜香', '浓郁下饭']
    }
  })),
  cookNotes: '少放盐少放油不要味精和鸡精多放葱姜蒜末炒出香味后加一点点冰糖提鲜大火收汁但是别糊锅底啦'.repeat(2),
  shoppingNotes: '葱姜蒜家里还有不用买青菜挑嫩一点的菜心番茄要买自然熟沙瓤软一点的五花肉挑三肥七瘦不要太肥'.repeat(2)
};
const boundedEncoded = shoppingListService.serializeMenuForShare(bloatedMenu);
assert(boundedEncoded.length <= 1800, `超长菜单分享编码必须控制在 1800 字符内防微信截断，实际=${boundedEncoded.length}`);
const restoredBloated = shoppingListService.deserializeSharedMenu(boundedEncoded, allDishes);
assert(restoredBloated && restoredBloated.slots.length === 4, '超长菜单预算裁剪后仍必须保持合法 JSON 并完整还原 4 道菜');

// 6D. 部分菜品缩略图已降级为 CDN/SVG 时，分享封面自动选择其余有效本地图
const partialFallbackPage = instantiatePage('pages/menu/result/index');
partialFallbackPage.setData({
  menu: {
    ...sampleMenu,
    slots: sampleMenu.slots.map((s, idx) => ({
      ...s,
      dish: {
        ...s.dish,
        thumbUrl: idx === 0 ? 'data:image/svg+xml;charset=utf-8,abc' : '/assets/dishes/dish_027.jpg'
      }
    }))
  }
});
assert.equal(partialFallbackPage.onShareTimeline().imageUrl, '/assets/dishes/dish_027.jpg');
assert.equal(partialFallbackPage.onShareAppMessage().imageUrl, '/assets/dishes/dish_027.jpg');

// 6E. 空 menu 状态调用分享不抛错，且 SVG 降级图片不透传给微信分享封面
for (const menuPagePath of ['pages/menu/result/index', 'pages/menu/shopping/index', 'pages/cook/view/index']) {
  const mp = instantiatePage(menuPagePath);
  mp.setData({
    menu: {},
    dishes: [{ name: '测试菜', thumbUrl: 'data:image/svg+xml;charset=utf-8,abc' }]
  });
  const mMsg = mp.onShareAppMessage({ from: 'menu' });
  const mTl = mp.onShareTimeline();
  assert(mMsg.path.startsWith('/pages/cook/view/index'), `${menuPagePath} 空菜单转发应回退安全路径`);
  assert.equal(mTl.imageUrl, DEFAULT_TIMELINE_IMAGE_URL, `${menuPagePath} SVG 降级封面不得直接作为分享封面`);
  assert.equal(mMsg.imageUrl, DEFAULT_SHARE_IMAGE_URL, `${menuPagePath} SVG 降级封面不得作为朋友转发封面`);
}
console.log('✅ 阶段 6: SlotRole 修复、自定义菜水合、双层编码、超长裁剪与局部降级封面校验通过');

// 7. 朋友圈单页模式 (scene === 1154) 全页打开、UI 避让与云登录态跳过验证
appInstance.globalData.currentMenu = null;
storage.clear();

const resultSharer = instantiatePage('pages/menu/result/index');
resultSharer.setData({ menu: sampleMenu });
const resultTl = resultSharer.onShareTimeline();
assert(resultTl.query.startsWith('data='), '结果页分享朋友圈 query 应携带 data 参数');
const resultDataParam = resultTl.query.slice('data='.length);

mockScene = 1154;
cloudCallHistory = [];
const resultViewer = instantiatePage('pages/menu/result/index');
resultViewer.onLoad({ data: resultDataParam });
resultViewer.onShow();
assert.equal(resultViewer.data.isSinglePage, true, '单页模式打开结果页必须设置 isSinglePage=true');
assert.equal(resultViewer.data.menu.slots.length, sampleMenu.slots.length, '单页模式打开结果页应精确还原菜单槽位');

const shoppingSharer = instantiatePage('pages/menu/shopping/index');
shoppingSharer.setData({
  menu: sampleMenu,
  dishes: sampleMenu.slots.map(s => s.dish),
  cookNotes: sampleMenu.cookNotes,
  shoppingNotes: sampleMenu.shoppingNotes
});
const shoppingTl = shoppingSharer.onShareTimeline();
const shoppingDataParam = shoppingTl.query.slice('data='.length);

const shoppingViewer = instantiatePage('pages/menu/shopping/index');
shoppingViewer.onLoad({ data: shoppingDataParam });
shoppingViewer.onShow();
assert.equal(shoppingViewer.data.isSinglePage, true, '单页模式打开交付页必须设置 isSinglePage=true');
assert.equal(shoppingViewer.data.dishes.length, sampleMenu.slots.length, '单页模式打开交付页应精确还原菜品列表');
assert.equal(shoppingViewer.data.cookNotes, '100%瘦肉少放盐');
assert.equal(shoppingViewer.data.shoppingNotes, '挑50%以上红熟番茄');

const cookViewer = instantiatePage('pages/cook/view/index');
cookViewer.onLoad({ data: shoppingDataParam });
cookViewer.onShow();
assert.equal(cookViewer.data.isSinglePage, true, '单页模式打开大厨端必须设置 isSinglePage=true');

const indexViewer = instantiatePage('pages/index/index');
indexViewer.onLoad();
indexViewer.onShow();
assert.equal(indexViewer.data.isSinglePage, true, '单页模式打开首页必须设置 isSinglePage=true 避让自定义导航栏');

// 从单页模式切入普通小程序模式 (scene 1154 -> 1155) 时必须恢复正常交互栏与分享菜单
mockScene = 1155;
resultViewer.onShow();
assert.equal(resultViewer.data.isSinglePage, false, '从单页模式进入小程序后 isSinglePage 必须恢复为 false');
indexViewer.onShow();
assert.equal(indexViewer.data.isSinglePage, false, '首页进入普通模式后必须恢复自定义导航栏');

// 验证单页模式下 mine/history/dishes 不触发云鉴权/云拉取，且 dishes/custom-add 具备单页模式避让
mockScene = 1154;
cloudCallHistory = [];
const mineSingle = instantiatePage('pages/mine/index');
mineSingle.onShow();
const historySingle = instantiatePage('pages/history/index');
historySingle.onShow();
const dishesSingle = instantiatePage('pages/dishes/index');
dishesSingle.onShow();
const customAddSingle = instantiatePage('pages/dishes/custom-add/index');
customAddSingle.onLoad();
customAddSingle.onShow();
assert.equal(dishesSingle.data.isSinglePage, true, '单页模式打开菜库页必须设置 isSinglePage=true');
assert.equal(customAddSingle.data.isSinglePage, true, '单页模式打开私房菜录入页必须设置 isSinglePage=true');
assert.equal(cloudCallHistory.length, 0, '单页模式下 mine/history/dishes 不得发起云鉴权或云数据同步');

mockScene = 1155;
dishesSingle.onShow();
customAddSingle.onShow();
assert.equal(dishesSingle.data.isSinglePage, false, '退出单页模式后菜库页 isSinglePage 必须恢复为 false');
assert.equal(customAddSingle.data.isSinglePage, false, '退出单页模式后私房菜录入页 isSinglePage 必须恢复为 false');

// 验证 WXML 避让条件存在
for (const wxmlRel of [
  'miniprogram/pages/index/index.wxml',
  'miniprogram/pages/menu/result/index.wxml',
  'miniprogram/pages/menu/shopping/index.wxml',
  'miniprogram/pages/cook/view/index.wxml',
  'miniprogram/pages/dishes/index.wxml',
  'miniprogram/pages/dishes/custom-add/index.wxml'
]) {
  const wxml = fs.readFileSync(path.resolve(wxmlRel), 'utf-8');
  assert(wxml.includes('!isSinglePage'), `${wxmlRel} 必须包含 !isSinglePage 避让控制`);
}
console.log('✅ 阶段 7: 朋友圈单页模式 UI 避让、状态恢复与免登录态隔离全部通过');

// 8. shopping 页 saveNotesToMenu 返回值与分享上下文组装（不依赖 setData 同步回写 this.data）
mockScene = 1001;
const emptyShoppingPage = instantiatePage('pages/menu/shopping/index');
emptyShoppingPage.setData({ menu: {}, dishes: [], cookNotes: '少盐', shoppingNotes: '嫩叶' });
const emptySaved = emptyShoppingPage.saveNotesToMenu();
assert.deepEqual(emptySaved, {}, '无有效槽位时 saveNotesToMenu 应原样返回 this.data.menu');

clipboardCalls = [];
emptyShoppingPage.handleCopyTextForCook();
assert.equal(clipboardCalls.length, 0, '空菜单调用 handleCopyTextForCook 不得写入剪贴板');

emptyShoppingPage.setData({ menu: {}, dishes: [{ name: '测试菜', thumbUrl: DEFAULT_SHARE_IMAGE_URL }] });
emptyShoppingPage.handleCopyTextForCook();
assert.equal(clipboardCalls.length, 0, '无有效槽位且无日期信息时 handleCopyTextForCook 不得输出未定义文本');

const asyncSetDataShoppingPage = instantiatePage('pages/menu/shopping/index');
const initialMenuSnapshot = JSON.parse(JSON.stringify(sampleMenu));
initialMenuSnapshot.cookNotes = '旧做饭叮嘱';
initialMenuSnapshot.shoppingNotes = '旧买菜交代';
asyncSetDataShoppingPage.setData({
  menu: initialMenuSnapshot,
  dishes: initialMenuSnapshot.slots.map(s => s.dish),
  cookNotes: '最新叮嘱：不要放香菜',
  shoppingNotes: '最新交代：五花肉买精一点'
});

// 模拟 setData 延迟异步，调用后不立即同步回写 this.data.menu
let deferredSetDataPayloads = [];
asyncSetDataShoppingPage.setData = (payload) => {
  deferredSetDataPayloads.push(payload);
};

const returnedMenu = asyncSetDataShoppingPage.saveNotesToMenu();
assert.equal(returnedMenu.cookNotes, '最新叮嘱：不要放香菜', 'saveNotesToMenu 应直接返回带最新 cookNotes 的 TableMenu');
assert.equal(returnedMenu.shoppingNotes, '最新交代：五花肉买精一点', 'saveNotesToMenu 应直接返回带最新 shoppingNotes 的 TableMenu');
assert.equal(asyncSetDataShoppingPage.data.menu.cookNotes, '旧做饭叮嘱', '确认测试中 setData 未同步修改 this.data.menu');
assert(deferredSetDataPayloads.length === 1, 'saveNotesToMenu 仍应调用 setData 调度视图更新');

const copyPayloadAsync = asyncSetDataShoppingPage.buildCopyUrlPayload();
const restoredFromCopyAsync = shoppingListService.deserializeSharedMenu(copyPayloadAsync.query.slice('data='.length), allDishes);
assert.equal(restoredFromCopyAsync.cookNotes, '最新叮嘱：不要放香菜', 'buildCopyUrlPayload 必须使用 saveNotesToMenu 返回值中的最新 cookNotes');
assert.equal(restoredFromCopyAsync.shoppingNotes, '最新交代：五花肉买精一点', 'buildCopyUrlPayload 必须使用 saveNotesToMenu 返回值中的最新 shoppingNotes');

const msgAsync = asyncSetDataShoppingPage.onShareAppMessage();
const msgDataAsync = msgAsync.path.split('data=')[1];
const restoredFromMsgAsync = shoppingListService.deserializeSharedMenu(msgDataAsync, allDishes);
assert.equal(restoredFromMsgAsync.cookNotes, '最新叮嘱：不要放香菜', 'onShareAppMessage 必须使用 saveNotesToMenu 返回值中的最新 cookNotes');
assert.equal(restoredFromMsgAsync.shoppingNotes, '最新交代：五花肉买精一点', 'onShareAppMessage 必须使用 saveNotesToMenu 返回值中的最新 shoppingNotes');

const tlAsync = asyncSetDataShoppingPage.onShareTimeline();
const restoredFromTlAsync = shoppingListService.deserializeSharedMenu(tlAsync.query.slice('data='.length), allDishes);
assert.equal(restoredFromTlAsync.cookNotes, '最新叮嘱：不要放香菜', 'onShareTimeline 必须使用 saveNotesToMenu 返回值中的最新 cookNotes');
assert.equal(restoredFromTlAsync.shoppingNotes, '最新交代：五花肉买精一点', 'onShareTimeline 必须使用 saveNotesToMenu 返回值中的最新 shoppingNotes');

clipboardCalls = [];
asyncSetDataShoppingPage.handleCopyTextForCook();
assert.equal(clipboardCalls.length, 1, 'handleCopyTextForCook 应成功写入剪贴板');
assert(clipboardCalls[0].includes('最新叮嘱：不要放香菜'), 'handleCopyTextForCook 必须使用 saveNotesToMenu 返回值中的最新 cookNotes');
assert(clipboardCalls[0].includes('最新交代：五花肉买精一点'), 'handleCopyTextForCook 必须使用 saveNotesToMenu 返回值中的最新 shoppingNotes');

// 8B. 异步 setData 下输入/快捷备注交互也必须将最新值写入全局菜单与本地存储，且缺失 event 字段不崩溃
asyncSetDataShoppingPage.handleCookNotesInput({ detail: { value: '输入实时叮嘱：微辣即可' } });
assert.equal(appInstance.globalData.currentMenu.cookNotes, '输入实时叮嘱：微辣即可', '异步 setData 下 handleCookNotesInput 必须写入最新 cookNotes');
asyncSetDataShoppingPage.handleShoppingNotesInput({ detail: { value: '输入实时交代：买嫩豆腐' } });
assert.equal(appInstance.globalData.currentMenu.shoppingNotes, '输入实时交代：买嫩豆腐', '异步 setData 下 handleShoppingNotesInput 必须写入最新 shoppingNotes');
assert.doesNotThrow(() => asyncSetDataShoppingPage.handleCookNotesInput({}));
assert.doesNotThrow(() => asyncSetDataShoppingPage.appendCookNote({}));

// 8C. dishes 为空数组时自动回退从 menu.slots 提取菜品，且缺失日期时不得出现【undefined】
const fallbackDishesPage = instantiatePage('pages/menu/shopping/index');
const noDateMenu = {
  id: 'menu_no_date',
  mode: 'hearty_3_1',
  slots: sampleMenu.slots,
  portionScale: 1.8
};
fallbackDishesPage.setData({ menu: noDateMenu, dishes: [], cookNotes: '', shoppingNotes: '' });
const noDateMsg = fallbackDishesPage.onShareAppMessage();
assert.notEqual(noDateMsg.imageUrl, DEFAULT_SHARE_IMAGE_URL, 'dishes 为空但 menu.slots 有菜品时分享封面应从 slots 菜品提取');
const noDateTl = fallbackDishesPage.onShareTimeline();
assert(noDateTl.title.includes(sampleMenu.slots[0].dish.name), 'dishes 为空时朋友圈标题应回退从 menu.slots 提取菜名');
clipboardCalls = [];
fallbackDishesPage.handleCopyTextForCook();
assert.equal(clipboardCalls.length, 1, 'dishes 为空但 menu.slots 有效时仍应可复制大厨文本');
assert(!clipboardCalls[0].includes('undefined'), '缺省 targetDateText 与 date 时复制文本不得出现 undefined');
assert(clipboardCalls[0].includes('【明天】'), '缺省日期时应安全回退【明天】');

// 8D. 异常 slots 类型不崩溃，onLoad 在无 globalData 时不崩溃
const badSlotsPage = instantiatePage('pages/menu/shopping/index');
badSlotsPage.setData({ menu: { slots: 'invalid' }, dishes: [] });
assert.deepEqual(badSlotsPage.saveNotesToMenu(), { slots: 'invalid' }, '非数组 slots 时 saveNotesToMenu 应安全返回原 menu');
assert.doesNotThrow(() => badSlotsPage.onShareAppMessage());

const prevGetApp = global.getApp;
global.getApp = () => ({});
const isolatedShoppingPage = instantiatePage('pages/menu/shopping/index');
assert.doesNotThrow(() => isolatedShoppingPage.onLoad(), 'getApp() 缺失 globalData 时 shopping.onLoad 不得崩溃');
const isolatedResultPage = instantiatePage('pages/menu/result/index');
assert.doesNotThrow(() => isolatedResultPage.onLoad(), 'getApp() 缺失 globalData 时 result.onLoad 不得崩溃');
const isolatedCookPage = instantiatePage('pages/cook/view/index');
assert.doesNotThrow(() => isolatedCookPage.onLoad(), 'getApp() 缺失 globalData 时 cook/view.onLoad 不得崩溃');
global.getApp = prevGetApp;

console.log('✅ 阶段 8: shopping 页 saveNotesToMenu 返回值与统一分享上下文（异步 setData 与边界兜底）验证通过');

// 9. WXML Mustache 绑定安全性与 custom-add 口味高亮映射检查
for (const pagePath of allPages) {
  const wxml = fs.readFileSync(path.resolve('miniprogram', `${pagePath}.wxml`), 'utf-8');
  const bindings = wxml.match(/\{\{[\s\S]*?\}\}/g) || [];
  for (const expr of bindings) {
    assert(
      !/\.[a-zA-Z_$][a-zA-Z0-9_$]*\s*\(/.test(expr),
      `${pagePath}.wxml 严禁在 WXML Mustache 中调用 JS 原型方法（微信运行时不支持）: ${expr}`
    );
  }
}
const customAddWxml = fs.readFileSync(path.resolve('miniprogram/pages/dishes/custom-add/index.wxml'), 'utf-8');
assert(customAddWxml.includes('selectedTasteMap[item]'), 'custom-add/index.wxml 必须使用 selectedTasteMap[item] 渲染选中状态');
const customAddPage = instantiatePage('pages/dishes/custom-add/index');
assert.equal(customAddPage.data.selectedTasteMap['家常'], true, 'custom-add 初始应同步点亮默认口味映射');
customAddPage.toggleTaste({ currentTarget: { dataset: { taste: '微辣' } } });
assert.equal(customAddPage.data.selectedTasteMap['微辣'], true, 'toggleTaste 选中微辣后 selectedTasteMap 必须同步为 true');
customAddPage.toggleTaste({ currentTarget: { dataset: { taste: '家常' } } });
assert.equal(Boolean(customAddPage.data.selectedTasteMap['家常']), false, 'toggleTaste 取消家常后 selectedTasteMap 必须同步取消');
console.log('✅ 阶段 9: 全量 WXML 表达式兼容性与 custom-add 口味映射联动验证通过');

console.log('\n===============================================================');
console.log('🎉 全部 8 大页面分享/朋友圈/复制链接与单页模式回归测试 100% 通过！');
console.log('===============================================================\n');
