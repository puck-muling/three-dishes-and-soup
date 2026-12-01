/**
 * 微信小程序页面分享与朋友圈能力统一配置服务
 * 1. 安全开启右上角菜单「转发给朋友」「分享到朋友圈」「复制链接」
 * 2. 管理 wx.onCopyUrl / wx.offCopyUrl，保障状态页复制短链不丢菜单参数且不跨页污染
 * 3. 兼容朋友圈单页模式 (scene === 1154) 与低版本基础库
 * 4. 提供隐私安全的默认分享封面，避免家庭口令或个人记录页截屏泄露
 */
export const DEFAULT_SHARE_IMAGE_URL = '/assets/dishes/default_dish.jpg';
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
export function isSafeShareAssetPath(thumbUrl) {
    return (typeof thumbUrl === 'string' &&
        thumbUrl.startsWith('/assets/') &&
        /\.(jpg|jpeg|png)$/i.test(thumbUrl));
}
export function pickSafeShareImage(thumbUrl) {
    if (isSafeShareAssetPath(thumbUrl)) {
        return thumbUrl;
    }
    return DEFAULT_SHARE_IMAGE_URL;
}
export function pickSafeShareImageFromList(thumbUrls) {
    for (const url of thumbUrls || []) {
        if (typeof url === 'string' && isSafeShareAssetPath(url)) {
            return url;
        }
    }
    return DEFAULT_SHARE_IMAGE_URL;
}
