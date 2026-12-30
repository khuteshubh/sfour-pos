// Windows development launcher with a separate database and photo directory.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const data = process.env.SFOUR_DEV_DATA_DIR ? path.resolve(process.env.SFOUR_DEV_DATA_DIR) : path.join(root, '.dev-data');
fs.mkdirSync(data, { recursive: true });
const db = path.join(data, 'sfour.db');
if (!fs.existsSync(db)) fs.closeSync(fs.openSync(db, 'wx'));
const env = { ...process.env, NODE_ENV: 'development',
  SFOUR_DEV_DATA_DIR: data, SFOUR_DEV_PORT: '48431',
  SFOUR_DEV_RENDERER_PORT: '5179',
  FRAME_PHOTO_DIR: path.join(data, 'photos'),
  DATABASE_URL: 'file:' + db.split(path.sep).join('/') };
function run(file, args) {
  const result = spawnSync(process.execPath, [file, ...args], {cwd:root, env, stdio:'inherit'});
  if (result.status !== 0) process.exit(result.status || 1);
}
const modules = path.join(root, 'node_modules');
run(path.join(modules, 'typescript/bin/tsc'), ['-p','apps/server/tsconfig.json']);
run(path.join(modules, 'typescript/bin/tsc'), ['-p','apps/desktop/tsconfig.electron.json']);
run(path.join(modules, 'prisma/build/index.js'), ['migrate','deploy','--schema','apps/server/prisma/schema.prisma']);
const vite = spawn(process.execPath, [path.join(modules,'vite/bin/vite.js'),'--port',env.SFOUR_DEV_RENDERER_PORT],
  { cwd:path.join(root,'apps/desktop'), env, stdio:['ignore','pipe','inherit'] });
let electron;
let started = false;
vite.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  if (!started && chunk.toString().includes('Local:')) {
    started = true;
    electron = spawn(require('electron'), ['.'], {cwd:path.join(root,'apps/desktop'), env, stdio:'inherit'});
    electron.on('exit', code => { vite.kill(); process.exitCode = code || 0; });
    electron.on('error', err => { console.error(err); vite.kill(); process.exitCode = 1; });
  }
});
vite.on('exit', code => { if (!started) process.exitCode = code || 1; });
process.on('SIGINT', () => { if (electron) electron.kill(); vite.kill(); });
