"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_fs_1 = require("node:fs");
const node_crypto_1 = require("node:crypto");
const isDev = process.env.NODE_ENV === 'development';
if (isDev && process.env.SFOUR_DEV_DATA_DIR) {
    (0, node_fs_1.mkdirSync)(process.env.SFOUR_DEV_DATA_DIR, { recursive: true });
    electron_1.app.setPath('userData', process.env.SFOUR_DEV_DATA_DIR);
}
// ── Server process (only on main PC) ──────────────────────────────
let serverProcess = null;
/** Generates a stable secret from the machine's userData path so it
 *  survives restarts but is unique per installation. */
function deriveSecret(salt) {
    const base = electron_1.app.getPath('userData') + salt;
    return (0, node_crypto_1.createHash)('sha256').update(base).digest('hex');
}
/** Returns the path to the SQLite database in the user's AppData folder.
 *  This is unique per Windows user and per machine — each client gets
 *  their own isolated database. */
function getDbPath() {
    return (0, node_path_1.join)(electron_1.app.getPath('userData'), 'sfour.db');
}
/** Resolves the compiled server entry point.
 *  - In production: bundled inside app.asar/server/index.js
 *  - In development: apps/server/dist/index.js (run `npm run build:server` first) */
function getServerScript() {
    if (isDev) {
        // Development: server is in the workspace
        return (0, node_path_1.join)(__dirname, '../../server/dist/index.js');
    }
    // Production: server is bundled as an extraResource
    return (0, node_path_1.join)(process.resourcesPath, 'server', 'index.js');
}
/** Kills any process listening on port 4000 before starting a new server.
 *  Prevents EADDRINUSE when upgrading or restarting the app. */
function freePort4000() {
    if (isDev)
        return;
    try {
        const { execSync } = require('node:child_process');
        const out = execSync('netstat -ano | findstr :4000', { encoding: 'utf8', stdio: 'pipe' });
        const lines = out.split('\n').filter((l) => l.includes('LISTENING'));
        for (const line of lines) {
            const pid = line.trim().split(/\s+/).pop();
            if (pid && pid !== '0' && pid !== String(process.pid)) {
                console.log(`[SFOUR] Freeing port 4000 — killing PID ${pid}`);
                execSync(`taskkill /PID ${pid} /F`, { stdio: 'pipe' });
            }
        }
    }
    catch {
        // port already free — ignore
    }
}
/** Runs Prisma migrations on the client database before starting the server.
 *  Uses the prisma CLI bundled inside the server's node_modules. */
// async function runMigrations(dbPath: string): Promise<void> {
//   if (isDev) return; // dev uses ts-node-dev which handles migrations separately
//   const serverBase = join(process.resourcesPath, 'server');
//   const prismaBin = join(serverBase, 'node_modules', '.bin', 'prisma.cmd');
//   const schemaPath = join(serverBase, 'node_modules', 'prisma', 'schema.prisma');
//   // Try to find the prisma CLI
//   const prismaExe = existsSync(prismaBin) ? prismaBin : null;
//   if (!prismaExe) {
//     console.warn('[SFOUR] prisma CLI not found — skipping migrations');
//     return;
//   }
//   return new Promise((resolve) => {
//     const { spawn } = require('node:child_process') as typeof import('node:child_process');
//     const child = spawn(prismaExe, ['migrate', 'deploy'], {
//       env: {
//         ...process.env,
//         DATABASE_URL: `file:${dbPath}`,
//       },
//       cwd: serverBase,
//       stdio: 'pipe',
//     });
//     child.stdout?.on('data', (d: Buffer) => console.log('[MIGRATE]', d.toString().trim()));
//     child.stderr?.on('data', (d: Buffer) => console.warn('[MIGRATE ERR]', d.toString().trim()));
//     child.on('close', (code: number) => {
//       if (code !== 0) console.warn(`[SFOUR] Migration exited with code ${code} — may be OK if DB already exists`);
//       resolve(); // non-fatal — always continue
//     });
//     child.on('error', (err: Error) => {
//       console.warn('[SFOUR] Migration spawn error:', err.message);
//       resolve(); // non-fatal
//     });
//   });
// }
async function runMigrations(dbPath) {
    if (isDev)
        return;
    const serverBase = (0, node_path_1.join)(process.resourcesPath, 'server');
    const nodeExe = (0, node_path_1.join)(process.resourcesPath, 'node.exe');
    const prismaCli = (0, node_path_1.join)(serverBase, 'node_modules', 'prisma', 'build', 'index.js');
    const schemaPath = (0, node_path_1.join)(serverBase, 'prisma', 'schema.prisma');
    const requiredFiles = [nodeExe, prismaCli, schemaPath];
    for (const file of requiredFiles) {
        if (!(0, node_fs_1.existsSync)(file)) {
            throw new Error(`Required production file not found:\n${file}`);
        }
    }
    console.log('[SFOUR] Running Prisma migrations...');
    console.log('[SFOUR] Node:', nodeExe);
    console.log('[SFOUR] Prisma CLI:', prismaCli);
    console.log('[SFOUR] Schema:', schemaPath);
    console.log('[SFOUR] Database:', dbPath);
    const { spawn } = require('node:child_process');
    await new Promise((resolve, reject) => {
        const child = spawn(nodeExe, [prismaCli, 'migrate', 'deploy', '--schema', schemaPath], {
            cwd: serverBase,
            env: {
                ...process.env,
                NODE_ENV: 'production',
                DATABASE_URL: `file:${dbPath}`,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });
        child.stdout?.on('data', (data) => {
            console.log('[SFOUR MIGRATION]', data.toString().trim());
        });
        child.stderr?.on('data', (data) => {
            console.error('[SFOUR MIGRATION ERROR]', data.toString().trim());
        });
        child.once('error', (error) => {
            reject(new Error(`Could not launch Prisma migration: ${error.message}`));
        });
        child.once('close', (code) => {
            if (code === 0) {
                console.log('[SFOUR] Prisma migrations completed.');
                resolve();
            }
            else {
                reject(new Error(`Prisma migration failed with exit code ${code}`));
            }
        });
    });
}
/** Starts the Node.js server as a child process and resolves when it
 *  signals READY. The server runs on port 4000 using the client's own DB. */
function startServer() {
    return new Promise((resolve, reject) => {
        const serverScript = getServerScript();
        if (!(0, node_fs_1.existsSync)(serverScript)) {
            if (isDev) {
                resolve();
                return;
            }
            reject(new Error(`Server script not found at:\n${serverScript}\n\n` +
                `Make sure you ran: npm run build (in apps/server) before packaging.`));
            return;
        }
        const dbPath = getDbPath();
        const userDataPath = electron_1.app.getPath('userData');
        const serverDir = isDev
            ? (0, node_path_1.join)(__dirname, '../../server/dist')
            : (0, node_path_1.join)(process.resourcesPath, 'server');
        console.log('[SFOUR] Starting server...');
        console.log('[SFOUR] Server script:', serverScript);
        console.log('[SFOUR] Database path:', dbPath);
        console.log('[SFOUR] userData:', userDataPath);
        console.log('[SFOUR] serverDir (cwd):', serverDir);
        // Declare here so both utilityProcess and fork blocks can access it
        const serverLogs = [];
        const env = {
            ...process.env,
            PORT: isDev ? (process.env.SFOUR_DEV_PORT || '4000') : '4000',
            ...(isDev && process.env.SFOUR_DEV_DATA_DIR && { ELECTRON_RUN_AS_NODE: '1' }),
            DATABASE_URL: `file:${dbPath}`,
            NODE_ENV: isDev ? 'development' : 'production',
            JWT_SECRET: deriveSecret('jwt-access'),
            JWT_REFRESH_SECRET: deriveSecret('jwt-refresh'),
            JWT_EXPIRES_IN: '8h',
            JWT_REFRESH_EXPIRES_IN: '7d',
            ALLOWED_ORIGINS: '',
            IDLE_LOCK_MINUTES: '10',
            PRISMA_QUERY_ENGINE_LIBRARY: isDev
                ? undefined
                : (0, node_path_1.join)(process.resourcesPath, 'server', 'node_modules', '.prisma', 'client', 'query_engine-windows.dll.node'),
            SFOUR_USERDATA: userDataPath,
        };
        // ── Production: spawn server using Node.js ────────────────────
        if (!isDev && electron_1.app.isPackaged) {
            const { spawn } = require('node:child_process');
            const { writeFileSync, appendFileSync } = require('node:fs');
            const logFile = (0, node_path_1.join)(electron_1.app.getPath('desktop'), 'sfour-debug.log');
            const log = (msg) => {
                const line = `[${new Date().toISOString()}] ${msg}\n`;
                try {
                    appendFileSync(logFile, line);
                }
                catch { /* ignore */ }
                console.log(msg);
            };
            try {
                writeFileSync(logFile, `SFOUR Debug Log\n${'='.repeat(50)}\n`);
            }
            catch { /* ignore */ }
            // Find the best Node.js executable to run the server.
            // Priority: bundled node.exe > system node.exe > ELECTRON_RUN_AS_NODE
            const bundledNode = (0, node_path_1.join)(process.resourcesPath, 'node.exe');
            const systemNodePaths = [
                'C:\\Program Files\\nodejs\\node.exe',
                'C:\\Program Files (x86)\\nodejs\\node.exe',
                (0, node_path_1.join)(process.env.ProgramFiles ?? 'C:\\Program Files', 'nodejs', 'node.exe'),
                (0, node_path_1.join)(process.env.APPDATA ?? '', '..', 'Local', 'Programs', 'nodejs', 'node.exe'),
            ];
            let nodeExe = '';
            if ((0, node_fs_1.existsSync)(bundledNode)) {
                nodeExe = bundledNode;
                log(`Using bundled node: ${nodeExe}`);
            }
            else {
                const found = systemNodePaths.find(p => (0, node_fs_1.existsSync)(p));
                if (found) {
                    nodeExe = found;
                    log(`Using system node: ${nodeExe}`);
                }
                else {
                    // Last resort: use Electron with ELECTRON_RUN_AS_NODE
                    nodeExe = process.execPath;
                    log(`Using Electron as node (ELECTRON_RUN_AS_NODE): ${nodeExe}`);
                }
            }
            log(`serverScript = ${serverScript}`);
            log(`serverDir = ${serverDir}`);
            log(`serverScript exists = ${(0, node_fs_1.existsSync)(serverScript)}`);
            const spawnEnv = { ...env };
            if (nodeExe === process.execPath) {
                spawnEnv.ELECTRON_RUN_AS_NODE = '1';
            }
            let child;
            try {
                child = spawn(nodeExe, [serverScript], {
                    cwd: serverDir,
                    env: spawnEnv,
                    stdio: ['ignore', 'pipe', 'pipe'],
                    detached: false,
                });
                log(`spawn OK — pid: ${child.pid}`);
            }
            catch (spawnErr) {
                const msg = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
                log(`spawn FAILED: ${msg}`);
                reject(new Error(`spawn failed: ${msg}\n\nSee sfour-debug.log on Desktop`));
                return;
            }
            serverProcess = child;
            child.stdout?.on('data', (data) => {
                const line = data.toString().trim();
                if (line) {
                    log(`[SERVER] ${line}`);
                    serverLogs.push(line);
                }
            });
            child.stderr?.on('data', (data) => {
                const line = data.toString().trim();
                if (line) {
                    log(`[SERVER ERR] ${line}`);
                    serverLogs.push('ERR: ' + line);
                }
            });
            child.on('error', (err) => {
                log(`child error: ${err.message}`);
                reject(new Error(`Server process error: ${err.message}\n\nLog: ${logFile}`));
            });
            child.on('exit', (code) => {
                serverProcess = null;
                log(`child exited with code: ${code}`);
                if (code !== 0 && code !== null) {
                    const lastLogs = serverLogs.slice(-8).join('\n');
                    reject(new Error(`Server crashed (exit code ${code}).\n\nLog saved to Desktop: sfour-debug.log\n\nLast output:\n${lastLogs || '(none)'}`));
                }
            });
            // Poll /health every 500ms until server responds or times out
            const healthUrl = `http://localhost:${env.PORT ?? 4000}/health`;
            let attempts = 0;
            const maxAttempts = 120;
            const poll = setInterval(async () => {
                attempts++;
                try {
                    const http = require('node:http');
                    await new Promise((res, rej) => {
                        const req = http.get(healthUrl, (r) => {
                            if (r.statusCode === 200)
                                res();
                            else
                                rej(new Error(`status ${r.statusCode}`));
                            r.resume();
                        });
                        req.on('error', rej);
                        req.setTimeout(400, () => { req.destroy(); rej(new Error('timeout')); });
                    });
                    clearInterval(poll);
                    log('Server is READY (health check passed)');
                    resolve();
                }
                catch {
                    if (attempts >= maxAttempts) {
                        clearInterval(poll);
                        const lastLogs = serverLogs.slice(-8).join('\n');
                        reject(new Error(`Server did not start within 60s.\n\nLog saved to Desktop: sfour-debug.log\n\nLast output:\n${lastLogs || '(none)'}`));
                    }
                }
            }, 500);
            return;
        }
        // ── Development mode: use standard fork() ─────────────────────
        const { fork } = require('node:child_process');
        const child = fork(serverScript, [], {
            env,
            cwd: serverDir,
            silent: true,
            detached: false,
        });
        serverProcess = child;
        child.stdout?.on('data', (data) => {
            const line = data.toString().trim();
            console.log('[SERVER]', line);
            serverLogs.push(line);
        });
        child.stderr?.on('data', (data) => {
            const line = data.toString().trim();
            console.error('[SERVER ERR]', line);
            serverLogs.push('ERR: ' + line);
        });
        // Fresh DB on first launch takes ~10–20 seconds for Prisma migrations.
        // Give it 60 seconds total.
        const timeout = setTimeout(() => {
            console.error('[SFOUR] Server timeout after 60s');
            child.kill();
            reject(new Error('Server did not start within 60 seconds.\n\n' +
                'This can happen on the first launch while the database is being created.\n' +
                'Please close SFOUR and open it again — it should start faster the second time.'));
        }, 60000);
        child.on('message', (msg) => {
            if (msg === 'READY') {
                clearTimeout(timeout);
                console.log('[SFOUR] Server is READY');
                resolve();
            }
        });
        child.on('error', (err) => {
            clearTimeout(timeout);
            console.error('[SFOUR] Server fork error:', err);
            reject(new Error(`Failed to start server: ${err.message}`));
        });
        child.on('exit', (code, signal) => {
            serverProcess = null;
            clearTimeout(timeout);
            if (code !== 0 && code !== null) {
                const lastLogs = serverLogs.slice(-8).join('\n');
                console.error(`[SFOUR] Server exited with code ${code}, signal ${signal}`);
                reject(new Error(`Server crashed (exit code ${code}).\n\n` +
                    `Last output:\n${lastLogs || '(no output captured)'}\n\n` +
                    `Common causes:\n` +
                    `• Avast/antivirus blocking Node.js — add SFOUR to exceptions\n` +
                    `• Missing Prisma engine file\n` +
                    `• Port 4000 already in use`));
            }
        });
    });
}
// ── Local config persistence (which counter this PC is registered as) ──
function configPath() {
    return (0, node_path_1.join)(electron_1.app.getPath('userData'), 'counter-config.json');
}
function readConfig() {
    try {
        if ((0, node_fs_1.existsSync)(configPath())) {
            const config = JSON.parse((0, node_fs_1.readFileSync)(configPath(), 'utf-8'));
            if (isDev && process.env.SFOUR_DEV_PORT)
                config.apiBaseUrl = 'http://localhost:' + process.env.SFOUR_DEV_PORT;
            return config;
        }
    }
    catch {
        /* ignore corrupt config */
    }
    return isDev && process.env.SFOUR_DEV_PORT
        ? { apiBaseUrl: 'http://localhost:' + process.env.SFOUR_DEV_PORT } : {};
}
function writeConfig(cfg) {
    (0, node_fs_1.writeFileSync)(configPath(), JSON.stringify(cfg, null, 2), 'utf-8');
}
// ── IPC handlers exposed to the renderer ─────────────────────────────
electron_1.ipcMain.handle('app:getPcIdentifier', () => (0, node_os_1.hostname)());
electron_1.ipcMain.handle('app:getConfig', () => readConfig());
electron_1.ipcMain.handle('app:saveConfig', (_evt, cfg) => {
    const merged = { ...readConfig(), ...cfg };
    writeConfig(merged);
    return merged;
});
function escapeHtml(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}
function receiptHtml(lines, widthMm) {
    const rows = lines.map((line) => {
        if (line.type === 'BLANK')
            return '<div class="blank">&nbsp;</div>';
        if (line.type === 'DIVIDER') {
            return `<div class="div">${escapeHtml(line.text || '----------------')}</div>`;
        }
        const style = [
            line.bold ? 'font-weight:700' : '',
            line.double ? 'font-size:16px' : '',
            line.center || line.type === 'HEADER' && !line.left ? 'text-align:center' : '',
        ].filter(Boolean).join(';');
        if (line.left || line.right) {
            return `<div class="lr"${style ? ` style="${style}"` : ''}><span>${escapeHtml(line.left ?? '')}</span><span>${escapeHtml(line.right ?? '')}</span></div>`;
        }
        return `<div style="${style}">${escapeHtml(line.text ?? '')}</div>`;
    }).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 0; }
    html, body { margin: 0; padding: 1mm 2mm 2mm; width: ${widthMm}mm; color: #000; background: #fff;
      font-family: Consolas, 'Courier New', monospace; font-size: 12px; line-height: 1.25; }
    .lr { display: flex; justify-content: space-between; gap: 6px; }
    .lr span:last-child { text-align: right; white-space: nowrap; }
    .div { overflow: hidden; white-space: nowrap; }
    .blank { height: 3px; }
  </style></head><body>${rows}</body></html>`;
}
function ticketHeightMm(lines) {
    let mm = 8;
    for (const line of lines) {
        if (line.type === 'BLANK')
            mm += 2;
        else if (line.double)
            mm += 6;
        else
            mm += 4;
    }
    return Math.min(220, Math.max(24, Math.ceil(mm)));
}
async function resolvePrinterName(preferred) {
    const wanted = preferred.trim();
    // A saved name is sent straight to Windows. Listing every printer here
    // can freeze the billing window for a long time.
    if (wanted)
        return wanted;
    const host = electron_1.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible());
    if (!host)
        throw new Error('Save the printer name in Settings → Printer.');
    const printers = await host.webContents.getPrintersAsync();
    const fallback = printers.find((p) => p.isDefault && !/pdf|xps|onenote|fax/i.test(p.name));
    if (!fallback)
        throw new Error('Save the printer name in Settings → Printer.');
    return fallback.name;
}
function shopWindow() {
    return electron_1.BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible());
}
/**
 * Hands the slip to Windows and resolves as soon as the job is submitted.
 * The hidden window stays up until the printer answers, so the counter can
 * move on while paper is still coming out.
 */
function returnFocusToShop() {
    const shop = shopWindow();
    if (!shop)
        return;
    if (!shop.isFocused())
        shop.focus();
    shop.webContents.focus();
}
function printReceiptHtml(html, deviceName, widthMm, heightMm) {
    return new Promise((resolve, reject) => {
        const shop = shopWindow();
        const win = new electron_1.BrowserWindow({
            show: false,
            focusable: false,
            skipTaskbar: true,
            ...(shop ? { parent: shop } : {}),
            paintWhenInitiallyHidden: true,
            webPreferences: { contextIsolation: true, nodeIntegration: false },
        });
        let handedOff = false;
        let closed = false;
        const finish = (err) => {
            if (closed)
                return;
            closed = true;
            clearTimeout(loadTimer);
            clearTimeout(cleanup);
            if (!win.isDestroyed())
                win.destroy();
            returnFocusToShop();
            if (!handedOff) {
                handedOff = true;
                if (err)
                    reject(err);
                else
                    resolve();
            }
            else if (err) {
                shopWindow()?.webContents.send('print:failed', err.message);
            }
        };
        const loadTimer = setTimeout(() => {
            if (!handedOff)
                finish(new Error('The bill page could not be prepared.'));
        }, 4000);
        const cleanup = setTimeout(() => {
            if (!win.isDestroyed())
                win.destroy();
            returnFocusToShop();
        }, 60000);
        // Printing can activate this hidden window. Hide it again and give the
        // counter its keyboard and clicks back.
        win.on('show', () => {
            if (!win.isDestroyed())
                win.hide();
            returnFocusToShop();
        });
        win.webContents.once('did-fail-load', () => {
            finish(new Error('The bill page could not be prepared.'));
        });
        win.webContents.once('did-finish-load', () => {
            handedOff = true;
            resolve();
            returnFocusToShop();
            setImmediate(() => {
                if (win.isDestroyed())
                    return;
                win.webContents.print({
                    silent: true,
                    deviceName,
                    printBackground: false,
                    margins: { marginType: 'none' },
                    pageSize: {
                        width: Math.round(widthMm * 1000),
                        height: Math.round(heightMm * 1000),
                    },
                }, (success, reason) => {
                    finish(success ? undefined : new Error(reason || 'The printer did not accept the bill.'));
                });
                returnFocusToShop();
            });
        });
        win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch((err) => {
            finish(err instanceof Error ? err : new Error(String(err)));
        });
    });
}
// Prints the bill on the printer named in Settings. The name must match Windows.
electron_1.ipcMain.handle('print:receipt', async (_evt, options) => {
    try {
        const deviceName = await resolvePrinterName(options.printerName ?? '');
        const widthMm = options.profile?.paperWidthMm && options.profile.paperWidthMm >= 48
            ? options.profile.paperWidthMm
            : 80;
        const ticket = [...options.lines];
        if (options.profile?.showTokenSlip && options.tokenLines?.length) {
            ticket.push({ type: 'DIVIDER', text: '--------' }, ...options.tokenLines);
        }
        await printReceiptHtml(receiptHtml(ticket, widthMm), deviceName, widthMm, ticketHeightMm(ticket));
        return { success: true };
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
    }
});
// ── PDF export IPC ────────────────────────────────────────────────
// Renders HTML in a hidden window and exports to PDF.
electron_1.ipcMain.handle('report:exportPDF', async (_evt, htmlContent, defaultFilename) => {
    const { dialog } = await Promise.resolve().then(() => __importStar(require('electron')));
    const savePath = await dialog.showSaveDialog({
        title: 'Save PDF Report',
        defaultPath: defaultFilename,
        filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
    });
    if (savePath.canceled || !savePath.filePath) {
        return { success: false, cancelled: true };
    }
    return new Promise((resolve) => {
        const win = new electron_1.BrowserWindow({
            show: false,
            webPreferences: { nodeIntegration: false, contextIsolation: true },
        });
        win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));
        win.webContents.once('did-finish-load', () => {
            void win.webContents
                .printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 15, bottom: 15, left: 15, right: 15 } })
                .then((data) => {
                const { writeFileSync } = require('node:fs');
                writeFileSync(savePath.filePath, data);
                win.destroy();
                resolve({ success: true, path: savePath.filePath });
            })
                .catch((err) => {
                win.destroy();
                resolve({ success: false, error: String(err) });
            });
        });
    });
});
// ── File open/save dialog for Excel download ──────────────────────
electron_1.ipcMain.handle('dialog:saveFile', async (_evt, defaultFilename, buffer) => {
    const { dialog } = await Promise.resolve().then(() => __importStar(require('electron')));
    const savePath = await dialog.showSaveDialog({
        title: defaultFilename.toLowerCase().endsWith('.csv') ? 'Save CSV template' : 'Save Excel Report',
        defaultPath: defaultFilename,
        filters: defaultFilename.toLowerCase().endsWith('.csv')
            ? [{ name: 'CSV Files', extensions: ['csv'] }]
            : [{ name: 'Excel Files', extensions: ['xlsx'] }],
    });
    if (savePath.canceled || !savePath.filePath)
        return { success: false, cancelled: true };
    const { writeFileSync } = require('node:fs');
    writeFileSync(savePath.filePath, Buffer.from(buffer));
    return { success: true, path: savePath.filePath };
});
/** Billing keys Windows and Electron otherwise keep for themselves. */
const BILLING_KEYS = ['F2', 'F4', 'F9', 'F10', 'F12'];
let counterWindow = null;
function billingKeysReachTheCounter() {
    const win = counterWindow;
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized())
        return false;
    // Detached DevTools steals the keyboard even while the counter is on screen.
    return win.isFocused() || win.webContents.isFocused() || win.webContents.isDevToolsFocused();
}
function deliverBillingKey(key) {
    const win = counterWindow;
    if (!win || win.isDestroyed() || !billingKeysReachTheCounter())
        return;
    win.webContents.send('app:function-key', key);
}
function registerBillingShortcuts() {
    const missed = [];
    for (const key of BILLING_KEYS) {
        if (electron_1.globalShortcut.isRegistered(key))
            continue;
        const registered = electron_1.globalShortcut.register(key, () => deliverBillingKey(key));
        if (!registered)
            missed.push(key);
    }
    const win = counterWindow;
    if (!win || missed.length === 0)
        return;
    // A key Windows would not give us globally is caught on the counter window.
    win.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || input.alt || input.control || input.meta || input.isAutoRepeat)
            return;
        const key = BILLING_KEYS.find((name) => name === input.key || name === input.code);
        if (!key || !missed.includes(key))
            return;
        event.preventDefault();
        deliverBillingKey(key);
    });
}
function debugLog(message) {
    const logPath = (0, node_path_1.join)(electron_1.app.getPath('desktop'), 'sfour-debug.log');
    const line = `[${new Date().toISOString()}] ${message}\n`;
    try {
        (0, node_fs_1.appendFileSync)(logPath, line);
    }
    catch (error) {
        console.error('Could not write debug log:', error);
    }
    console.log(message);
}
function createWindow() {
    const win = new electron_1.BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 1024,
        minHeight: 700,
        title: 'SFOUR',
        icon: (0, node_path_1.join)(__dirname, '../SFOUR_logo.ico'),
        autoHideMenuBar: true,
        webPreferences: {
            preload: (0, node_path_1.join)(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
        },
    });
    win.webContents.on('did-finish-load', () => {
        console.log('[SFOUR] React frontend loaded successfully');
    });
    win.webContents.on('did-fail-load', (_event, code, description, url) => {
        console.error('[SFOUR] Frontend loading failed:', {
            code,
            description,
            url
        });
    });
    win.webContents.on('render-process-gone', (_event, details) => {
        console.error('[SFOUR] Renderer crashed:', details);
    });
    win.webContents.on('preload-error', (_event, preloadPath, error) => {
        console.error('[SFOUR] Preload error:', preloadPath, error);
    });
    counterWindow = win;
    // F10 opens the Windows menu bar and F12 opens DevTools. No menu, so those
    // keys can be registered as billing shortcuts instead.
    electron_1.Menu.setApplicationMenu(null);
    win.removeMenu();
    registerBillingShortcuts();
    win.on('closed', () => {
        if (counterWindow === win)
            counterWindow = null;
    });
    if (isDev) {
        win.loadURL('http://localhost:' + (process.env.SFOUR_DEV_RENDERER_PORT || '5173'));
        // Leave the keyboard on the counter. Focusing DevTools made every
        // shortcut look dead because the keys were typed into DevTools.
        if (!process.env.SFOUR_DEV_DATA_DIR)
            win.webContents.openDevTools({ mode: 'detach', activate: false });
    }
    else {
        // win.loadFile(join(__dirname, '../dist/index.html'));
        const frontendPath = (0, node_path_1.join)(__dirname, '../dist/index.html');
        console.log('[SFOUR] Frontend path:', frontendPath);
        console.log('[SFOUR] Frontend exists:', (0, node_fs_1.existsSync)(frontendPath));
        console.log('[SFOUR] Preload exists:', (0, node_fs_1.existsSync)((0, node_path_1.join)(__dirname, 'preload.js')));
        win.loadFile(frontendPath).catch((error) => {
            console.error('[SFOUR] Frontend loading error:', error);
        });
    }
}
electron_1.app.whenReady().then(async () => {
    // ── Register auto-start on Windows boot ──────────────────────
    if (!isDev) {
        electron_1.app.setLoginItemSettings({ openAtLogin: true, name: 'SFOUR' });
    }
    // ── Start server if this is the main PC ──────────────────────
    const cfg = readConfig();
    let mainWindowCreated = false;
    // Determine if this PC should run the server:
    // - In dev mode: always start server
    // - isMainPc explicitly true: start server
    // - isMainPc explicitly false: don't start (counter-only PC)
    // - isMainPc undefined AND setupDone=false: first launch → start server (wizard will set it)
    // - isMainPc undefined AND setupDone=true: old config without isMainPc → start server (safe default)
    const shouldStartServer = isDev
        || cfg.isMainPc === true
        || cfg.isMainPc === undefined; // default to main PC if not set
    if (shouldStartServer) {
        // Show a splash window while the server starts (first launch runs migrations)
        const splash = new electron_1.BrowserWindow({
            width: 420, height: 220, frame: false,
            resizable: false, center: true,
            icon: (0, node_path_1.join)(__dirname, '../SFOUR_logo.ico'),
            webPreferences: { contextIsolation: true, nodeIntegration: false },
        });
        const splashHtml = (title, body) => 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8">
        <style>*{margin:0;padding:0;box-sizing:border-box}
        body{display:flex;flex-direction:column;align-items:center;justify-content:center;
          height:100vh;padding:24px;background:#1a2029;color:#e6edf3;
          font-family:-apple-system,sans-serif;text-align:center}
        h2{font-size:18px;font-weight:700;margin-bottom:10px}
        p{font-size:12px;color:#9aa7b4;white-space:pre-wrap;line-height:1.5}
        .dots::after{content:'';animation:d 1.5s steps(3,end) infinite}
        @keyframes d{0%{content:''}33%{content:'.'}66%{content:'..'}100%{content:'...'}}
        </style></head><body><h2>${title}</h2>${body}</body></html>`);
        void splash.loadURL(splashHtml('SFOUR', `<p>Starting<span class="dots"></span></p>
       <p style="margin-top:8px;font-size:11px;color:#5a6673">
         First launch may take 10–30 seconds
       </p>`));
        // try {
        //   freePort4000();
        //   await runMigrations(getDbPath());
        //   await startServer();
        //   if (!splash.isDestroyed()) splash.destroy();
        // } catch (err) {
        //   const msg = err instanceof Error ? err.message : String(err);
        //   console.error('[SFOUR] Server failed:', msg);
        //   if (!splash.isDestroyed()) {
        //     void splash.loadURL(splashHtml(
        //       '⚠ SFOUR could not start',
        //       `<p style="color:#f85149;font-size:13px;margin-bottom:8px">Server failed to start</p>
        //        <p>${msg.replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>
        //        <p style="margin-top:12px;font-size:11px">Close and reopen SFOUR to try again.</p>`
        //     ));
        //   }
        //   return; // Don't open the main window — stay on error screen
        // }
        try {
            freePort4000();
            await runMigrations(getDbPath());
            await startServer();
            debugLog('SERVER READY - CREATING MAIN WINDOW');
            createWindow();
            mainWindowCreated = true;
            debugLog('MAIN WINDOW CREATED');
            if (!splash.isDestroyed()) {
                splash.destroy();
                debugLog('SPLASH WINDOW DESTROYED');
            }
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            debugLog(`SERVER STARTUP FAILED: ${msg}`);
            if (!splash.isDestroyed()) {
                void splash.loadURL(splashHtml('⚠ SFOUR could not start', `<p>${msg.replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`));
            }
            return;
        }
    }
    // createWindow();
    // app.on('activate', () => {
    //   if (BrowserWindow.getAllWindows().length === 0) createWindow();
    // });
    createWindow();
    isAppStarting = false;
    console.log('[SFOUR] Main POS window creation requested');
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});
// app.on('window-all-closed', () => {
//   if (process.platform !== 'darwin') app.quit();
// });
let isAppStarting = true;
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !isAppStarting) {
        electron_1.app.quit();
    }
});
electron_1.app.on('before-quit', () => {
    // Gracefully shut down the server before Electron exits
    if (serverProcess && !serverProcess.killed) {
        serverProcess.kill('SIGTERM');
        serverProcess = null;
    }
});
electron_1.app.on('will-quit', () => {
    electron_1.globalShortcut.unregisterAll();
});
// Print frame labels through the Windows print subsystem.
electron_1.ipcMain.handle('print:labels', async (_event, html, printer, a4, width, height) => {
    if (typeof html !== 'string' || html.length > 20000000 || !Number.isFinite(width) || !Number.isFinite(height) ||
        width < 20 || width > 210 || height < 15 || height > 297) {
        return { success: false, error: 'Invalid label settings' };
    }
    const win = new electron_1.BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    try {
        await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
        return await new Promise(resolve => {
            win.webContents.print({
                silent: Boolean(printer.trim()),
                ...(printer.trim() && { deviceName: printer.trim() }),
                printBackground: true,
                margins: { marginType: 'none' },
                pageSize: a4 ? 'A4' : { width: Math.round(width * 1000), height: Math.round(height * 1000) },
            }, (success, failureReason) => resolve(success ? { success } : { success, error: failureReason }));
        });
    }
    catch (e) {
        return { success: false, error: e instanceof Error ? e.message : 'Printing failed' };
    }
    finally {
        if (!win.isDestroyed())
            win.destroy();
    }
});
//# sourceMappingURL=main.js.map