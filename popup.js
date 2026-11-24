let currentStatus = null;
let durationTimer = null;
// 代理每 5 秒心跳一次刷新注册状态，popup 打开期间按这个间隔重取，否则开着弹窗看不到状态变化
const REFRESH_INTERVAL_MS = 3000;

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    console.log(message, sender, sendResponse);
    switch (message.action) {
        case 'status':
            renderStatus(message);
            break;

        default:
            break;
    }
    sendResponse()
    return true;
});

function updateConnStatus(isConnn) {
    var obj = document.getElementById('status');
    obj.innerHTML = isConnn ? "已连接" : '未连接';
    obj.className = isConnn ? "status-text conn" : "status-text disconn";
    if (isConnn) {
        showElement('conn', false);
        showElement('disconn', true);
    } else {
        showElement('conn', true);
        showElement('disconn', false);
    }
}

function showElement(id, isShow) {
    document.getElementById(id).style.display = isShow ? 'block' : 'none';
}

function pad2(n) {
    return String(n).padStart(2, '0');
}

function formatVersion(version, exeName) {
    if (!version) {
        return '未知';
    }
    // 调试版主程序是 FastGestures_d.exe
    return exeName === 'FastGestures_d.exe' ? version + '（调试版）' : version;
}

function formatTime(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} `
        + `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function renderRegistered(rawInfo) {
    const el = document.getElementById('info-registered');
    if (!rawInfo) {
        el.textContent = '-';
        el.className = 'info-value';
        el.title = '';
        return;
    }
    // 旧版代理没有这个字段，别把它当成「未注册」
    if (typeof rawInfo.registered !== 'boolean') {
        el.textContent = '未知（旧版代理）';
        el.className = 'info-value';
        el.title = '';
        return;
    }
    el.textContent = rawInfo.registered ? '已注册' : '未注册';
    el.className = rawInfo.registered ? 'info-value ok' : 'info-value err';
    el.title = rawInfo.registered ? '' : 'FastGestures 主程序未运行，或未接受该代理的报到';
}

function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

function stopDuration() {
    if (durationTimer) {
        clearInterval(durationTimer);
        durationTimer = null;
    }
}

function startDuration() {
    stopDuration();
    durationTimer = setInterval(function () {
        if (currentStatus && currentStatus.connectedAt) {
            document.getElementById('info-duration').textContent = formatDuration(Date.now() - currentStatus.connectedAt);
        }
    }, 1000);
}

function renderStatus(status) {
    currentStatus = status;
    updateConnStatus(status.isConn);

    const list = document.getElementById('info-list');
    if (!status.isConn) {
        list.style.display = 'none';
        stopDuration();
        return;
    }

    const info = status.info || {};
    list.style.display = 'block';
    document.getElementById('info-host').textContent = formatVersion(info.host, info.host_exe);
    renderRegistered(status.info);
    document.getElementById('info-agent').textContent = info.agent || '未知（旧版代理）';
    document.getElementById('info-ext').textContent = status.extVersion || '-';
    document.getElementById('info-port').textContent = info.port ? info.port : '-';
    document.getElementById('info-time').textContent = status.connectedAt ? formatTime(status.connectedAt) : '-';
    document.getElementById('info-duration').textContent = status.connectedAt
        ? formatDuration(Date.now() - status.connectedAt)
        : '-';
    startDuration();
}

function checkStatus() {
    // 给bg.js发消息，查询连接状态
    chrome.runtime.sendMessage({ action: 'checkstatus' }, function (response) {
        // chrome.action.setIcon({ path: response ? 'icon/icon48.png' : 'icon/icon-disabled.png' });
        // updateConnStatus(response);
        if (chrome.runtime.lastError) {
            console.log(chrome.runtime.lastError)
        }
    });
}

document.addEventListener('DOMContentLoaded', function () {
    // 初始化时检查下状态
    checkStatus();
    setInterval(function () {
        chrome.runtime.sendMessage({ action: 'refreshinfo' }, function () {
            if (chrome.runtime.lastError) {
                console.log(chrome.runtime.lastError);
            }
        });
    }, REFRESH_INTERVAL_MS);
    document.querySelector('#conn').addEventListener('click', function () {
        // 给bg.js发消息
        chrome.runtime.sendMessage({ action: 'conn' }, function (response) {
            // checkStatus();
            //console.log(response);
            if (chrome.runtime.lastError) {
                console.log(chrome.runtime.lastError)
            }
        });

    });
    document.querySelector('#disconn').addEventListener('click', function () {
        // 给bg.js发消息
        chrome.runtime.sendMessage({ action: 'disconn' }, function (response) {
            // setTimeout(() => {
            // 	checkStatus();
            // }, 2000);
            if (chrome.runtime.lastError) {
                console.log(chrome.runtime.lastError)
            }
        });

    });
    document.querySelector('#reconn').addEventListener('click', function () {
        // 给bg.js发消息
        chrome.runtime.sendMessage({ action: 'reconn' }, function (response) {
            if (chrome.runtime.lastError) {
                console.log(chrome.runtime.lastError)
            }
            // checkStatus();
        });
    });
    // document.querySelector('#send').addEventListener('click', function () {
    // 	// 给bg.js发消息
    // 	chrome.runtime.sendMessage({ action: 'message', content: '我的应用程序，您好！' }, function (response) {
    // 		console.log(response);
    // 	});

    // });

    return true;
});
