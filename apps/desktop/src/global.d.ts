export interface LocalConfig {
  counterId?: number;
  counterName?: string;
  apiBaseUrl?: string;
  setupDone?: boolean;
  printerName?: string;
  isMainPc?: boolean;        // true = this PC runs the server
  pendingShopName?: string;
  pendingShopPhone?: string;
  pendingShopAddress?: string;
  pendingShopGstin?: string;
  pendingBusinessType?: string;
}

export interface PrintOptions {
  lines: Array<{
    type: string; text?: string; left?: string; right?: string;
    bold?: boolean; center?: boolean; double?: boolean;
  }>;
  tokenLines: Array<{
    type: string; text?: string; left?: string; right?: string;
    bold?: boolean; center?: boolean; double?: boolean;
  }>;
  profile: {
    name: string; charsPerLine: number; autoCut: boolean;
    openDrawer: boolean; fontScale: number; showTokenSlip: boolean;
  };
  printerName: string;
}

declare global {
  interface Window {
    desktop: {
      getPcIdentifier: () => Promise<string>;
      getConfig: () => Promise<LocalConfig>;
      saveConfig: (cfg: LocalConfig) => Promise<LocalConfig>;
      printReceipt: (opts: PrintOptions) => Promise<{ success: boolean; fallback?: boolean; warning?: string; error?: string }>;
      printLabels: (html: string, printer: string, a4: boolean, width: number, height: number) => Promise<{ success: boolean; error?: string }>;
      onPrintFailed: (cb: (message: string) => void) => () => void;
      onFunctionKey: (cb: (key: string) => void) => () => void;
      exportPDF: (html: string, filename: string) => Promise<{ success: boolean; cancelled?: boolean; path?: string; error?: string }>;
      saveFile: (filename: string, buffer: ArrayBuffer) => Promise<{ success: boolean; cancelled?: boolean; path?: string; error?: string }>;
    };
  }
}

export {};
