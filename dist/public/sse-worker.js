'use strict'

// One shared EventSource per browser (per plugin), fanned out to every tab
// through MessagePorts. Tabs come and go; this worker stays alive while at
// least one tab is connected, so we never hold one HTTP connection per tab.

let es = null
let currentUrl = ''
let ports = new Set()
let retry = 0
let retryTimer = 0
let state = 'idle'

function postAll(message) {
    for (const port of ports) {
        try { port.postMessage(message) }
        catch { ports.delete(port) }
    }
}

function setState(next) {
    state = next
    postAll({ type: 'status', state: state })
}

function closeStream() {
    clearTimeout(retryTimer)
    retryTimer = 0
    if (es) {
        try { es.close() } catch {}
        es = null
    }
}

function connect() {
    closeStream()
    if (!currentUrl || !ports.size)
        return
    setState('connecting')
    try {
        es = new EventSource(currentUrl)
    }
    catch {
        setState('error')
        return
    }
    es.onopen = () => {
        retry = 0
        setState('open')
    }
    es.onmessage = event => {
        if (event.data)
            postAll({ type: 'msg', data: event.data })
    }
    es.onerror = () => {
        setState('error')
        closeStream()
        if (!ports.size)
            return
        retry = Math.min(retry + 1, 6)
        const delay = Math.min(15000, 800 * Math.pow(2, retry)) + Math.random() * 500
        retryTimer = setTimeout(connect, delay)
    }
}

self.onconnect = event => {
    const port = event.ports[0]
    ports.add(port)
    port.onmessage = message => {
        const data = message.data || {}
        if (data.type === 'subscribe') {
            if (typeof data.url === 'string' && data.url && data.url !== currentUrl) {
                currentUrl = data.url
                retry = 0
                connect()
            }
            else {
                port.postMessage({ type: 'status', state: state })
            }
        }
        else if (data.type === 'close') {
            ports.delete(port)
            if (!ports.size) {
                currentUrl = ''
                closeStream()
                setState('idle')
            }
        }
    }
    port.start()
    if (currentUrl)
        port.postMessage({ type: 'status', state: state })
}
