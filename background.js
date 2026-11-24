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
    // popup 没打开时没有接收方，lastError 属正常情况
    chrome.runtime.sendMessage(buildStatus(), function () {
        if (chrome.runtime.lastError) {
            console.log(chrome.runtime.lastError);
        }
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
        console.log(e);
    }
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (chrome.runtime.lastError) {
        console.log(chrome.runtime.lastError)
    }
    console.log(message);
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


async function sendConnStatus() {
    try {
        const isConn = !!port;
        chrome.action.setIcon({path: isConn ? 'icon/icon48.png' : 'icon/icon-disabled.png'}).then((result) => {
            console.log(result)
        }, (err) => {
            console.log(err);
        });
        broadcastStatus();
    } catch (e) {
        console.log(e)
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
        if (chrome.runtime.lastError) {
            console.log(chrome.runtime.lastError)
        }
        // 能收到消息说明代理工作正常，重置退避
        reconnectDelay = 1000;
        console.log("rev ", response);

        // 代理回报的主程序版本、代理版本与监听端口
        if (response.action === 'info') {
            agentInfo = response.content || null;
            broadcastStatus();
            return true;
        }

        // 扩展脚本
        if (response.action === 'script_ex') {
            try {
                this.fg = fg;
                evalCore.getEvalInstance(this)(response.content);
            } catch (e) {
                console.log(e);

            }
            return true;
        }


        //执行标签页脚本
        // 在页面执行消息并返回信息
        if (response.action !== 'script') {
            return true;
        }

        const tab = await fg.getCurrentTab()
        if (!tab) {
            return true;
        }
        if (!response.content) {
            return true;
        }
        let scriptContent = response.content;
        chrome.scripting.executeScript(
            {
                target: {tabId: tab.id},
                func: injectPageScript,
                args: [scriptContent],
            },
            // function (result) {
            // 	console.log('Result = ' + result);
            // 	port.postMessage({ text: result[0].result + (new Date()).getTime() });
            // }
            (injectionResults) => {
                if (chrome.runtime.lastError) {
                    console.log(chrome.runtime.lastError)
                }
                let data = {};
                try {

                    if (!injectionResults) {
                        data = fg.getMessageData('', 'return');
                        return;
                    }
                    //console.log(injectionResults);
                    //for (const frameResult of injectionResults) {
                    //console.log('返回值为:', injectionResults);
                    // 	console.log('Result = ' + result);
                    //let content = encodeURIComponent((injectionResults[0].result));
                    let content = injectionResults[0].result;
                    data = fg.getMessageData(content, 'return');
                    //}
                } catch (e) {
                    if (port) {
                        data = fg.getMessageData(e.message, 'return');
                    } else {
                        console.log(e.message);
                    }
                } finally {
                    if (data.content === 'evalCore is not defined') {
                        data.content = '请刷新当前标签页后重试! :(';
                    }
                    data['callkey'] = response['callkey'];
                    console.log('执行JS返回结果为: ', data);
                    port && port.postMessage(data);
                }
            }
            //(injectionResults) => displaySearch(injectionResults[0].result)
        );


        return true;

    });
    curPort.onDisconnect.addListener(function (response) {
        if (chrome.runtime.lastError) {
            console.log(chrome.runtime.lastError)
        }
        // 旧连接的回调：port 已经指向新连接，别把它清掉
        if (port !== curPort) {
            return
        }
        console.log("disconnect", response);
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
connectHost().then(r => {
    console.log(r)
});
