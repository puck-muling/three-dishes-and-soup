import { shoppingListService } from '../../../services/shoppingListService.js';
import { dataProvider } from '../../../services/dataProvider.js';
import { preferenceService } from '../../../services/preferenceService.js';
import { historyService } from '../../../services/historyService.js';
import { menuRecommendationEngine } from '../../../services/menuRecommendation.js';
import { imageService } from '../../../services/imageService.js';
import { clearPageCopyUrl, enablePageShareMenu, isSinglePageMode, pickSafeShareImageFromList } from '../../../services/shareService.js';
Page({
    data: {
        activeView: 'cook',
        menu: {},
        dishes: [],
        shoppingList: [],
        cookNotes: '',
        shoppingNotes: '',
        quickCookNotes: ['少放盐', '少放油', '微辣即可', '肉煸干一点', '排骨汤多煲会儿'],
        quickShoppingNotes: ['家里有葱姜蒜不买', '青菜要嫩叶', '番茄挑沙瓤软的', '肉买后腿肉'],
        isSinglePage: false,
    },
    onLoad(options) {
        this.setData({ isSinglePage: isSinglePageMode() });
        enablePageShareMenu({
            copyUrlHandler: () => this.buildCopyUrlPayload()
        });
        const app = typeof getApp === 'function' ? getApp() : null;
        let menu = null;
        if (options && options.data) {
            const allDishes = dataProvider.getAllDishes();
            menu = shoppingListService.deserializeSharedMenu(options.data, allDishes);
            if (menu && app?.globalData) {
                app.globalData.currentMenu = menu;
            }
        }
        if (!menu) {
            menu = (app?.globalData?.currentMenu || null);
            if (!menu) {
                try {
                    menu = wx.getStorageSync('active_table_menu');
                }
                catch (e) { }
            }
        }
        if (!menu || !Array.isArray(menu.slots) || menu.slots.length === 0) {
            const preferences = preferenceService.getPreferences();
            const history = historyService.getHistory();
            const allDishes = dataProvider.getAllDishes();
            menu = menuRecommendationEngine.generateMenu({
                mode: 'hearty_3_1',
                currentMonth: new Date().getMonth() + 1,
                preferences,
                history,
                allDishes,
                portionScale: 1.8,
                targetDateDay: 'tomorrow'
            });
            if (app?.globalData) {
                app.globalData.currentMenu = menu;
            }
            try {
                wx.setStorageSync('active_table_menu', menu);
            }
            catch (e) { }
        }
        const dishes = (menu.slots || []).filter(s => s && s.dish).map(s => s.dish);
        const shoppingList = shoppingListService.generateShoppingList(dishes, menu.portionScale || 1.8);
        this.setData({
            menu,
            dishes,
            shoppingList,
            cookNotes: menu.cookNotes || '',
            shoppingNotes: menu.shoppingNotes || '',
        });
    },
    switchView(e) {
        const view = e.currentTarget.dataset.view;
        this.setData({ activeView: view });
    },
    handleCookNotesInput(e) {
        const text = typeof e?.detail?.value === 'string' ? e.detail.value : '';
        this.setData({ cookNotes: text });
        this.saveNotesToMenu({ cookNotes: text });
    },
    appendCookNote(e) {
        const text = e?.currentTarget?.dataset?.text;
        if (!text)
            return;
        let current = (this.data.cookNotes || '').trim();
        if (current.includes(text)) {
            wx.showToast({ title: '已添加过该叮嘱', icon: 'none' });
            return;
        }
        if (current) {
            current = `${current}，${text}`;
        }
        else {
            current = text;
        }
        this.setData({ cookNotes: current });
        this.saveNotesToMenu({ cookNotes: current });
        wx.showToast({ title: `已添加：${text}`, icon: 'none' });
    },
    handleShoppingNotesInput(e) {
        const text = typeof e?.detail?.value === 'string' ? e.detail.value : '';
        this.setData({ shoppingNotes: text });
        this.saveNotesToMenu({ shoppingNotes: text });
    },
    appendShoppingNote(e) {
        const text = e?.currentTarget?.dataset?.text;
        if (!text)
            return;
        let current = (this.data.shoppingNotes || '').trim();
        if (current.includes(text)) {
            wx.showToast({ title: '已添加过该交代', icon: 'none' });
            return;
        }
        if (current) {
            current = `${current}，${text}`;
        }
        else {
            current = text;
        }
        this.setData({ shoppingNotes: current });
        this.saveNotesToMenu({ shoppingNotes: current });
        wx.showToast({ title: `已添加：${text}`, icon: 'none' });
    },
    toggleItemCheck(e) {
        const idx = e.currentTarget.dataset.index;
        const list = this.data.shoppingList;
        list[idx].checked = !list[idx].checked;
        this.setData({ shoppingList: list });
        try {
            if (typeof wx !== 'undefined' && wx.vibrateShort) {
                wx.vibrateShort({ type: 'light' });
            }
        }
        catch (err) { }
    },
    saveNotesToMenu(overrides) {
        const { menu } = this.data;
        if (!menu || !Array.isArray(menu.slots) || menu.slots.length === 0) {
            return menu;
        }
        const cookNotes = overrides?.cookNotes !== undefined ? overrides.cookNotes : (this.data.cookNotes ?? '');
        const shoppingNotes = overrides?.shoppingNotes !== undefined ? overrides.shoppingNotes : (this.data.shoppingNotes ?? '');
        const updatedMenu = {
            ...menu,
            cookNotes,
            shoppingNotes
        };
        this.setData({ menu: updatedMenu });
        const app = typeof getApp === 'function' ? getApp() : null;
        if (app?.globalData) {
            app.globalData.currentMenu = updatedMenu;
        }
        try {
            wx.setStorageSync('active_table_menu', updatedMenu);
        }
        catch (e) { }
        return updatedMenu;
    },
    buildShareContext() {
        const menu = this.saveNotesToMenu();
        const slotDishes = Array.isArray(menu?.slots)
            ? menu.slots.filter(s => s && s.dish).map(s => s.dish)
            : [];
        const dataDishes = Array.isArray(this.data.dishes) ? this.data.dishes.filter(Boolean) : [];
        const dishes = (dataDishes.length > 0 ? dataDishes : slotDishes);
        const dayLabel = menu?.targetDateText || menu?.date || '明天';
        const hasSerializableSlots = Array.isArray(menu?.slots) && menu.slots.some(s => s && s.dish && s.dish.name);
        const compactData = hasSerializableSlots ? shoppingListService.serializeMenuForShare(menu) : '';
        const imageUrl = pickSafeShareImageFromList(dishes.map(d => d?.thumbUrl));
        return {
            menu,
            dishes,
            dayLabel,
            compactData,
            imageUrl,
        };
    },
    onShow() {
        this.setData({ isSinglePage: isSinglePageMode() });
        enablePageShareMenu({
            copyUrlHandler: () => this.buildCopyUrlPayload()
        });
    },
    onHide() {
        clearPageCopyUrl();
    },
    onUnload() {
        clearPageCopyUrl();
    },
    buildCopyUrlPayload() {
        const { dayLabel, compactData } = this.buildShareContext();
        return {
            query: compactData ? `data=${compactData}` : '',
            title: `做饭看板与买菜清单【${dayLabel}】`,
        };
    },
    onShareAppMessage() {
        const { dayLabel, compactData, imageUrl } = this.buildShareContext();
        return {
            title: `👨‍🍳 大厨好！这是【${dayLabel}】的做饭与买菜清单`,
            path: compactData ? `/pages/cook/view/index?data=${compactData}` : '/pages/cook/view/index',
            imageUrl,
        };
    },
    onShareTimeline() {
        const { dishes, dayLabel, compactData } = this.buildShareContext();
        const dishNames = dishes.filter(d => d && d.name).map(d => d.name).slice(0, 4).join(' + ');
        const imageUrl = pickSafeShareImageFromList(dishes.map(d => d?.thumbUrl), true);
        return {
            title: dishNames ? `🛒 【${dayLabel}】买菜与做饭清单：${dishNames}` : `🛒 四季三餐【${dayLabel}】买菜清单`,
            query: compactData ? `data=${compactData}` : '',
            imageUrl,
        };
    },
    handleCopyTextForCook() {
        const { menu, dishes } = this.buildShareContext();
        const hasSlots = Array.isArray(menu?.slots) && menu.slots.length > 0;
        if (!menu || (!hasSlots && !menu.targetDateText && !menu.date) || dishes.length === 0)
            return;
        const copyText = shoppingListService.generateTextForCook(menu, dishes);
        wx.setClipboardData({
            data: copyText,
            success: () => {
                wx.showModal({
                    title: '复制成功！',
                    content: '已包含给大厨的做饭叮嘱与买菜特别交代，可直接粘贴发给大厨啦！',
                    showCancel: false,
                    confirmText: '好的',
                    confirmColor: '#2C5E43'
                });
            }
        });
    },
    handleCookDishImageError(e) {
        const index = e?.currentTarget?.dataset?.index;
        if (typeof index !== 'number')
            return;
        const dish = this.data.dishes[index];
        if (!dish)
            return;
        const nextUrl = imageService.getNextFallbackUrl(dish.thumbUrl, dish.category);
        if (nextUrl !== dish.thumbUrl) {
            const key = `dishes[${index}].thumbUrl`;
            this.setData({ [key]: nextUrl });
        }
    }
});
