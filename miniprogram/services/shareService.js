/**
 * 微信小程序页面分享与朋友圈能力统一配置服务
 * 1. 安全开启右上角菜单「转发给朋友」「分享到朋友圈」「复制链接」
 * 2. 管理 wx.onCopyUrl / wx.offCopyUrl，保障状态页复制短链不丢菜单参数且不跨页污染
 * 3. 兼容朋友圈单页模式 (scene === 1154) 与低版本基础库
 * 4. 提供隐私安全的默认分享封面，避免家庭口令或个人记录页截屏泄露
 */
export const DEFAULT_SHARE_IMAGE_URL = '/assets/icons/share_brand_cover.jpg';
export const DEFAULT_TIMELINE_IMAGE_URL = '/assets/icons/share_brand_square.jpg';
export const DEVTOOLS_SHARE_BRAND_HTTPS_URL = 'https://raw.githubusercontent.com/puck-muling/three-dishes-and-soup/main/docs/avatar/avatar_option_pot.jpg';
export const DEVTOOLS_MINIPROGRAM_ASSET_BASE = 'https://raw.githubusercontent.com/puck-muling/three-dishes-and-soup/main/miniprogram';
export function getCurrentScene() {
    try {
        if (typeof wx === 'undefined')
            return undefined;
        const enterOpts = typeof wx.getEnterOptionsSync === 'function' ? wx.getEnterOptionsSync() : null;
        const launchOpts = typeof wx.getLaunchOptionsSync === 'function' ? wx.getLaunchOptionsSync() : null;
        return enterOpts?.scene ?? launchOpts?.scene;
    }
    catch (e) {
        return undefined;
    }
}
export function isSinglePageMode() {
    return getCurrentScene() === 1154;
}
export function clearPageCopyUrl() {
    try {
        if (typeof wx !== 'undefined' && typeof wx.offCopyUrl === 'function') {
            wx.offCopyUrl();
        }
    }
    catch (e) {
        // 兼容低版本基础库
    }
}
export function bindPageCopyUrl(handler) {
    clearPageCopyUrl();
    if (!handler || isSinglePageMode())
        return;
    try {
        if (typeof wx !== 'undefined' && typeof wx.onCopyUrl === 'function') {
            wx.onCopyUrl(handler);
        }
    }
    catch (e) {
        // 兼容低版本基础库
    }
}
export function enablePageShareMenu(options) {
    try {
        if (typeof wx === 'undefined')
            return;
        if (isSinglePageMode()) {
            // 朋友圈单页模式下禁止调用 wx.showShareMenu / wx.onCopyUrl，避免系统提示“请前往小程序使用完整服务”
            return;
        }
        if (typeof wx.showShareMenu === 'function') {
            wx.showShareMenu({
                withShareTicket: false,
                menus: ['shareAppMessage', 'shareTimeline'],
                fail: () => {
                    // 低版本基础库或部分平台不支持 menus 参数时，回退标准 showShareMenu 以保障转发与复制链接可用
                    try {
                        wx.showShareMenu({
                            withShareTicket: false,
                            fail: () => { }
                        });
                    }
                    catch (err) { }
                }
            });
        }
        bindPageCopyUrl(options?.copyUrlHandler);
    }
    catch (e) {
        // 兼容低版本基础库或非微信测试运行时
    }
}
export function isDevtoolsSimulator() {
    try {
        if (typeof wx === 'undefined')
            return false;
        const deviceInfo = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : null;
        if (deviceInfo?.platform === 'devtools')
            return true;
        const sysInfo = typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null;
        return sysInfo?.platform === 'devtools';
    }
    catch (e) {
        return false;
    }
}
export function isSafeShareAssetPath(thumbUrl) {
    return (typeof thumbUrl === 'string' &&
        thumbUrl.startsWith('/assets/') &&
        /\.(jpg|jpeg|png)$/i.test(thumbUrl));
}
/**
 * 微信开发者工具 2.x 的「发送给虚拟好友」/「分享到朋友圈」弹窗不会代理 /__pageframe__/ 本地包静态路径，
 * 在 devtools 模拟器环境映射为远端 HTTPS 资产使预览图正常显示；真机保留代码包本地路径以确保离线 0ms 必出图。
 */
export function resolveShareImageUrl(localAssetPath) {
    if (!isDevtoolsSimulator()) {
        return localAssetPath;
    }
    if (localAssetPath === DEFAULT_SHARE_IMAGE_URL ||
        localAssetPath === DEFAULT_TIMELINE_IMAGE_URL) {
        return DEVTOOLS_SHARE_BRAND_HTTPS_URL;
    }
    if (localAssetPath.startsWith('/assets/')) {
        return `${DEVTOOLS_MINIPROGRAM_ASSET_BASE}${localAssetPath}`;
    }
    return DEVTOOLS_SHARE_BRAND_HTTPS_URL;
}
export function getDefaultShareImageUrl(forTimeline = false) {
    return resolveShareImageUrl(forTimeline ? DEFAULT_TIMELINE_IMAGE_URL : DEFAULT_SHARE_IMAGE_URL);
}
export function pickSafeShareImage(thumbUrl, forTimeline = false) {
    if (isSafeShareAssetPath(thumbUrl)) {
        return resolveShareImageUrl(thumbUrl);
    }
    return getDefaultShareImageUrl(forTimeline);
}
export function pickSafeShareImageFromList(thumbUrls, forTimeline = false) {
    for (const url of thumbUrls || []) {
        if (typeof url === 'string' && isSafeShareAssetPath(url)) {
            return resolveShareImageUrl(url);
        }
    }
    return getDefaultShareImageUrl(forTimeline);
}
