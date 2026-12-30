// dotenv is only needed in development. In production Electron passes env vars directly.
if (process.env.NODE_ENV !== 'production') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv/config');
}

import app from './app';
import { logger } from './utils/logger';
import { prisma } from './utils/prisma';
import { scheduleNightlyBackup } from './services/backup.service';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 4000;

/** Kill any process using PORT so we can claim it. Windows only. */
function killProcessOnPort(port: number): void {
  try {
    const { execSync } = require('node:child_process') as typeof import('node:child_process');
    // Find the PID using netstat
    const output = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8' });
    const lines = output.split('\n').filter((l) => l.includes('LISTENING'));
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && pid !== '0') {
        logger.info(`⚡ Killing process ${pid} on port ${port}`);
        execSync(`taskkill /PID ${pid} /F`, { stdio: 'pipe' });
      }
    }
  } catch {
    // ignore — port may already be free
  }
}

async function bootstrap() {
  try {
    await prisma.$connect();
    logger.info('✅ Database connected');

    const server = app.listen(PORT, '0.0.0.0', () => {
      logger.info(`🚀 SFOUR Server running on port ${PORT}`);
      logger.info(`   Environment : ${process.env.NODE_ENV}`);
      logger.info(`   API Base    : http://localhost:${PORT}/api`);

      // Signal Electron that the server is ready.
      // process.send only exists when forked by Electron main.
      if (typeof process.send === 'function') {
        process.send('READY');
      }
    });

    // Handle EADDRINUSE — kill the old process and retry once
    server.on('error', async (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && process.env.SFOUR_DEV_DATA_DIR) {
        logger.error('Development port is already in use. Choose another SFOUR_DEV_PORT.');
        process.exit(1);
      }
      if (err.code === 'EADDRINUSE') {
        logger.warn(`⚠ Port ${PORT} in use — killing old process and retrying...`);
        killProcessOnPort(PORT);
        // Wait 1 second then retry
        await new Promise((r) => setTimeout(r, 1000));
        server.listen(PORT, '0.0.0.0');
      } else {
        logger.error('Server error:', err);
        process.exit(1);
      }
    });

    scheduleNightlyBackup();

    const shutdown = async (signal: string) => {
      logger.info(`${signal} received — shutting down gracefully`);
      server.close(async () => {
        await prisma.$disconnect();
        logger.info('Server closed');
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

bootstrap();
