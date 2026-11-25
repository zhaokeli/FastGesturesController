let fg = {
    // 手势脚本要作用在「浏览器里当前显示的那个标签页」上，不要求浏览器是系统焦点窗口。
    // lastFocusedWindow 在没有焦点窗口时（窗口全在后台、刚启动、焦点在别的程序）查询结果为空，
    // 所以按「聚焦窗口 → 非最小化窗口 → 任意活动标签页」逐级降级，取不到才返回 null
    getCurrentTab: async function () {
        try {
            const [focusedTab] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
            if (focusedTab) {
                return focusedTab;
            }
            const activeTabs = await chrome.tabs.query({active: true});
            if (!activeTabs.length) {
                return null;
            }
            const windows = await chrome.windows.getAll({windowTypes: ['normal']});
            const windowMap = new Map(windows.map(item => [item.id, item]));
            // 优先正常窗口（排除开发者工具、扩展弹窗这类 popup 窗口）
            const inNormalWindows = activeTabs.filter(tab => windowMap.has(tab.windowId));
            const candidates = inNormalWindows.length ? inNormalWindows : activeTabs;
            const visibleTabs = candidates.filter(tab => windowMap.get(tab.windowId)?.state !== 'minimized');
            const pool = visibleTabs.length ? visibleTabs : candidates;
            return pool.find(tab => windowMap.get(tab.windowId)?.focused) || pool[0];
        } catch (e) {
            console.log(e);
            return null;
        }
    },
    getSpecificTabs: async function (queryOptions) {
        let tabs = await chrome.tabs.query(queryOptions);
        return tabs;
    },
    actionTabs: async function (command) {
        try {
            // 所有相对位置都以 getCurrentTab() 返回的那个标签页为准：浏览器没有焦点窗口时它可能来自
            // 另一个窗口，再用 chrome.windows.getCurrent() 的 id 去筛就会算出别的窗口里的标签页
            const currentTab = await fg.getCurrentTab();
            if (!currentTab) {
                return [];
            }
            if (command === "all-tabs") {
                return await fg.getSpecificTabs({windowId: currentTab.windowId});
            }
            const currentTabIndex = currentTab.index;
            const specificTabs = await fg.getSpecificTabs({active: false, pinned: false, windowId: currentTab.windowId});
            // const tabIds = new Array(specificTabs.length);

            let reTabIds = null;

            if (command === 'other-tabs') {
                reTabIds = specificTabs.map((tab) => tab.id);
            } else if (command === 'left-tabs') {
                reTabIds = specificTabs.filter((tab) => tab.index < currentTabIndex).map((tab) => tab.id);
            } else if (command === 'right-tabs') {
                reTabIds = specificTabs.filter((tab) => tab.index > currentTabIndex).map((tab) => tab.id);
            } else if (command === 'left-tab') {
                reTabIds = specificTabs.slice(currentTabIndex - 1, currentTabIndex).map(tab => tab.id);
            } else if (command === 'right-tab') {
                reTabIds = specificTabs.slice(currentTabIndex, currentTabIndex + 1).map(tab => tab.id);
            }

            return reTabIds;
        } catch (e) {
            console.log(e)
            return [];
        }
    },
    getMessageData: function (content, action) {
        return {
            action: action,
            content: content
        };
    },
    activateTabByTitleKeyword: async function (keyword) {
        try {
            if (!keyword) return false;

            const currentWindow = await chrome.windows.getCurrent();
            const tabs = await chrome.tabs.query({ windowId: currentWindow.id });

            const targetTab = tabs.find(tab =>
                tab.title && tab.title.toLowerCase().includes(keyword.toLowerCase())
            );

            if (targetTab) {
                await chrome.tabs.update(targetTab.id, { active: true });
                await chrome.windows.update(currentWindow.id, { focused: true });
                return true;
            }

            return false;
        } catch (e) {
            console.log(e);
            return false;
        }
    }

};
export {fg}