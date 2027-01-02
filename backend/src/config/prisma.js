import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
import { logDbEvent } from './logger.js';

const globalForPrisma = globalThis;

function buildPrismaClient() {
  const client = new PrismaClient({
    log: [
      { emit: 'event', level: 'error' },
      ...(env.isProd ? [] : [{ emit: 'event', level: 'warn' }]),
    ],
  });

  client.$on('error', (e) => {
    logDbEvent('prisma_error', { message: e.message, target: e.target }, 'error');
  });

  if (!env.isProd) {
    client.$on('warn', (e) => {
      logDbEvent('prisma_warn', { message: e.message, target: e.target }, 'warn');
    });
  }

  return client;
}

export const prisma = globalForPrisma.__hrmsPrisma || buildPrismaClient();

if (!env.isProd) {
  globalForPrisma.__hrmsPrisma = prisma;
}
