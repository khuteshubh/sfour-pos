"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
// Exposed to the renderer as window.desktop
electron_1.contextBridge.exposeInMainWorld('desktop', {
    getPcIdentifier: () => electron_1.ipcRenderer.invoke('app:getPcIdentifier'),
    getConfig: () => electron_1.ipcRenderer.invoke('app:getConfig'),
    saveConfig: (cfg) => electron_1.ipcRenderer.invoke('app:saveConfig', cfg),
    printReceipt: (opts) => electron_1.ipcRenderer.invoke('print:receipt', opts),
    printLabels: (html, printer, a4, width, height) => electron_1.ipcRenderer.invoke('print:labels', html, printer, a4, width, height),
    onPrintFailed: (cb) => {
        const listener = (_event, message) => cb(message);
        electron_1.ipcRenderer.on('print:failed', listener);
        return () => electron_1.ipcRenderer.removeListener('print:failed', listener);
    },
    onFunctionKey: (cb) => {
        const listener = (_event, key) => cb(key);
        electron_1.ipcRenderer.on('app:function-key', listener);
        return () => electron_1.ipcRenderer.removeListener('app:function-key', listener);
    },
    exportPDF: (html, filename) => electron_1.ipcRenderer.invoke('report:exportPDF', html, filename),
    saveFile: (filename, buffer) => electron_1.ipcRenderer.invoke('dialog:saveFile', filename, buffer),
});
//# sourceMappingURL=preload.js.map