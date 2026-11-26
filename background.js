'use strict';
import './js/umd.min.js'
import {fg} from './utils.js'

let port = null;
// 代理回报的版本与端口，断开后清空
let agentInfo = null;
// 本次连接建立时间，popup 用它算已连接时长
let connectedAt = 0;
const RECONNECT_ALARM = 'fg-agent-reconnect';
const RECONNECT_MAX_DELAY = 30000;
let reconnectTimer = null;
let reconnectDelay = 1000;
let manualDisconnect = false;

function clearReconnect() {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    // 扩展刚改过 manifest 还没重新加载时 chrome.alarms 可能不存在，缺它不能连带重连一起崩掉
    chrome.alarms?.clear(RECONNECT_ALARM);
}

function scheduleReconnect() {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
    }
    // setTimeout 只覆盖 service worker 还活着的短时掉线，长掉线靠 alarm 兜底；连续失败按指数退避，避免死循环拉起进程
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!port) {
            connectHost(false);
        }
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_DELAY);
    chrome.alarms?.create(RECONNECT_ALARM, {periodInMinutes: 0.5});
}

chrome.alarms?.onAlarm.addListener((alarm) => {
    if (alarm.name === RECONNECT_ALARM && !port && !manualDisconnect) {
        connectHost(false);
    }
});

function buildStatus() {
    return {
        action: 'status',
        isConn: !!port,
        extVersion: chrome.runtime.getManifest().version,
        info: agentInfo,
        connectedAt: connectedAt,
    };
}

function broadcastStatus() {
    // popup 没打开时没有接收方，lastError 属正常情况，读一次抑制告警即可
    chrome.runtime.sendMessage(buildStatus(), function () {
        void chrome.runtime.lastError;
    });
}

function requestAgentInfo() {
    if (!port) {
        return;
    }
    try {
        port.postMessage(fg.getMessageData('', 'info'));
    } catch (e) {
        // 端口刚好断开时 postMessage 会抛异常，重连后会重新问
        console.error('[FG] 询问代理信息失败', e);
    }
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    // 只有脚本执行相关的日志进控制台，其余（refreshinfo/checkstatus 这类高频消息）静默
    // 给popup回应消息
    //sendResponse('这是bg.js给的返回值');
    //连接主机代理
    switch (message.action) {
        case 'checkstatus':
            sendConnStatus();
            // 信息没拿到、或上次回来时端口还是 0（早于代理 bind 完成）就再问一次
            if (!agentInfo || !agentInfo.port) {
                requestAgentInfo();
            }
            break;
        case 'refreshinfo':
            // popup 定时刷新用，注册状态随时可能被心跳改写
            requestAgentInfo();
            break;
        case 'disconn':
            // 用户主动断开，不要再自动重连
            manualDisconnect = true;
            clearReconnect();
            if (port) {
                port.postMessage(fg.getMessageData('', 'exit'));
            }
            break;
        case 'conn':
            connectHost(true);
            break;
        case 'reconn':
            connectHost(true);
            break;
        case 'message':
            port && port.postMessage(fg.getMessageData('msg', message.content));
            break;
        default:
            console.log(message, sender, sendResponse);
            break;
    }
    return true;

});


function injectPageScript(payload) {
    try {
        //window.fg = fg;
        const evil = evalCore.getEvalInstance(window, {timeout: 10000});

        return evil(payload);
    } catch (e) {
        return e.message;
    }
}

// 只要收到 script 就必须回包：代理在等这一个 callkey，不回包它只能等到超时（曾经表现为 /runjs 返回 200 + 空 body）
function replyToAgent(response, content, isError) {
    const data = fg.getMessageData(content, 'return');
    data['callkey'] = response['callkey'];
    if (isError) {
        console.error('[FG] 脚本报错:', content, 'callkey=', response['callkey']);
    } else {
        console.log('[FG] 脚本返回值:', content === '' ? '(无返回值)' : content, 'callkey=', response['callkey']);
    }
    if (!port) {
        console.warn('[FG] 代理已断开，丢弃回包', response['callkey']);
        return;
    }
    try {
        port.postMessage(data);
    } catch (e) {
        // 端口刚好断开时 postMessage 会抛异常，重连后代理会重新下发
        console.error('[FG] 回包发送失败', e);
    }
}


async function sendConnStatus() {
    try {
        const isConn = !!port;
        chrome.action.setIcon({path: isConn ? 'icon/icon48.png' : 'icon/icon-disabled.png'}).catch((err) => {
            console.error('[FG] 更新扩展图标失败', err);
        });
        broadcastStatus();
    } catch (e) {
        console.error('[FG] 广播连接状态失败', e);
    }
}

async function connectHost(force) {

    manualDisconnect = false;
    if (force) {
        // 用户主动连接，重置退避
        reconnectDelay = 1000;
    }
    if (port && !force) {
        return
    }
    if (port) {
        port.disconnect();
    }
    // let hostName = "com.fastgestures.agent";
    // let port = chrome.runtime.connectNative(hostName);
    //updateResult("result1", "已连接");
    port = chrome.runtime.connectNative('com.fastgestures.agent');
    const curPort = port;
    connectedAt = Date.now();
    agentInfo = null;
    clearReconnect();
    curPort.onMessage.addListener(async function (response) {
        // 能收到消息说明代理工作正常，重置退避
        reconnectDelay = 1000;

        // 代理回报的主程序版本、代理版本与监听端口
        if (response.action === 'info') {
            agentInfo = response.content || null;
            broadcastStatus();
            return true;
        }

        // 扩展脚本：脚本在 SW 里跑，异常也要回包，否则等返回值的调用方只能等到超时
        if (response.action === 'script_ex') {
            console.log('[FG] 执行后台脚本:', response.content, 'callkey=', response['callkey']);
            try {
                this.fg = fg;
                const ret = evalCore.getEvalInstance(this)(response.content);
                // eval 返回 Promise 时异常是异步抛的，同步 catch 接不到
                if (ret && typeof ret.then === 'function') {
                    ret.then(() => replyToAgent(response, ''), (e) => replyToAgent(response, (e && e.message) || String(e), true));
                } else {
                    replyToAgent(response, '');
                }
            } catch (e) {
                replyToAgent(response, (e && e.message) || String(e), true);
            }
            return true;
        }


        //执行标签页脚本
        // 在页面执行消息并返回信息
        if (response.action !== 'script') {
            return true;
        }

        if (!response.content) {
            replyToAgent(response, 'script content is empty', true);
            return true;
        }

        console.log('[FG] 执行页面脚本:', response.content, 'callkey=', response['callkey']);
        let tab = null;
        try {
            tab = await fg.getCurrentTab();
        } catch (e) {
            console.error('[FG] 获取当前标签页失败', e);
        }
        if (!tab) {
            replyToAgent(response, '没有找到可执行脚本的标签页，请确认浏览器窗口未最小化', true);
            return true;
        }
        try {
            chrome.scripting.executeScript(
                {
                    target: {tabId: tab.id},
                    func: injectPageScript,
                    args: [response.content],
                },
                (injectionResults) => {
                    let content = '';
                    let isError = false;
                    try {
                        if (!injectionResults || !injectionResults.length) {
                            isError = true;
                            // 读一次抑制 Unchecked runtime.lastError，顺便把真实原因带回去
                            content = 'executeScript 没有返回结果：' + (chrome.runtime.lastError?.message || '页面不允许注入脚本');
                        } else {
                            const result = injectionResults[0].result;
                            // 脚本本来就没有返回值是正常情况，保持空串，不要伪造成报错
                            content = (result === undefined) ? '' : result;
                        }
                    } catch (e) {
                        isError = true;
                        content = e.message;
                    }
                    if (content === 'evalCore is not defined') {
                        isError = true;
                        content = '请刷新当前标签页后重试! :(';
                    }
                    replyToAgent(response, content, isError);
                }
                //(injectionResults) => displaySearch(injectionResults[0].result)
            );
        } catch (e) {
            // executeScript 自身抛异常（权限缺失、tabId 已失效等）时回调不会来，必须在这里补回包
            replyToAgent(response, (e && e.message) || String(e), true);
        }


        return true;

    });
    curPort.onDisconnect.addListener(function (response) {
        // 旧连接的回调：port 已经指向新连接，别把它清掉
        if (port !== curPort) {
            void chrome.runtime.lastError;
            return
        }
        console.warn('[FG] 与代理连接断开', chrome.runtime.lastError?.message || '');
        // port.postMessage({ text: "我的应用程序，您好！" });
        chrome.action.setIcon({path: 'icon/icon-disabled.png'});
        port = null;
        agentInfo = null;
        connectedAt = 0;
        sendConnStatus();
        if (manualDisconnect) {
            clearReconnect();
        } else {
            scheduleReconnect();
        }
    });
    // 连接建立后主动问一次信息，旧版代理不认这条消息，popup 会显示未知
    requestAgentInfo();
    await sendConnStatus();
    //port.postMessage({ text: "我的应用程序，您好！" });

    return true;
}


//首次连接
connectHost().catch((e) => console.error('[FG] 首次连接代理失败', e));
