import { contextBridge, ipcRenderer } from 'electron';

export interface LocalConfig {
  counterId?: number;
  counterName?: string;
  apiBaseUrl?: string;
}

export interface ReceiptLine {
  type: string;
  text?: string;
  left?: string;
  right?: string;
  bold?: boolean;
  center?: boolean;
  double?: boolean;
}

export interface PrintOptions {
  lines: ReceiptLine[];
  tokenLines: ReceiptLine[];
  profile: {
    name: string;
    charsPerLine: number;
    autoCut: boolean;
    openDrawer: boolean;
    fontScale: number;
    showTokenSlip: boolean;
  };
  printerName: string;
}

export interface PrintResult {
  success: boolean;
  fallback?: boolean;
  warning?: string;
  error?: string;
}

// Exposed to the renderer as window.desktop
contextBridge.exposeInMainWorld('desktop', {
  getPcIdentifier: (): Promise<string> => ipcRenderer.invoke('app:getPcIdentifier'),
  getConfig: (): Promise<LocalConfig> => ipcRenderer.invoke('app:getConfig'),
  saveConfig: (cfg: LocalConfig): Promise<LocalConfig> =>
    ipcRenderer.invoke('app:saveConfig', cfg),
  printReceipt: (opts: PrintOptions): Promise<PrintResult> =>
    ipcRenderer.invoke('print:receipt', opts),
  printLabels: (html: string, printer: string, a4: boolean, width: number, height: number): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('print:labels', html, printer, a4, width, height),
  onPrintFailed: (cb: (message: string) => void): (() => void) => {
    const listener = (_event: unknown, message: string) => cb(message);
    ipcRenderer.on('print:failed', listener);
    return () => ipcRenderer.removeListener('print:failed', listener);
  },
  onFunctionKey: (cb: (key: string) => void): (() => void) => {
    const listener = (_event: unknown, key: string) => cb(key);
    ipcRenderer.on('app:function-key', listener);
    return () => ipcRenderer.removeListener('app:function-key', listener);
  },
  exportPDF: (html: string, filename: string): Promise<{ success: boolean; cancelled?: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('report:exportPDF', html, filename),
  saveFile: (filename: string, buffer: ArrayBuffer): Promise<{ success: boolean; cancelled?: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('dialog:saveFile', filename, buffer),
});
