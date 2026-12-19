import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { HealthResponse } from '../shared/types.js';
import { automationService } from './automation/index.js';
import { closeDb, getDb } from './db/database.js';
import { resolveProjectRoot } from './security/crypto.js';
import { accountRoutes } from './routes/accounts.js';
import { automationRoutes } from './routes/automation.js';
import { backupRoutes } from './routes/backup.js';
import { HttpError } from './routes/httpError.js';
import { memberRoutes } from './routes/members.js';

function readAppVersion(projectRoot: string): string {
  try {
    const pkgPath = path.join(projectRoot, 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback to default version
  }
  return '1.0.0';
}

function detectEdgeAvailable(): boolean {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    candidates.push(path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  }
  return candidates.some((filePath) => fs.existsSync(filePath));
}

export interface CreateServerOptions {
  logger?: boolean;
}

export async function createServer(options: CreateServerOptions = {}): Promise<FastifyInstance> {
  const projectRoot = resolveProjectRoot();
  const appVersion = readAppVersion(projectRoot);
  const webDistDir = path.join(projectRoot, 'web', 'dist');
  const hasWebDist = fs.existsSync(path.join(webDistDir, 'index.html'));

  // Initialize database up front so schema & directories are ready before handling requests
  getDb();

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 10 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  // Unified error handler returning clear Chinese message + code
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
    }

    const fastifyErr = error as FastifyError;

    if (fastifyErr.code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
      return reply.code(400).send({
        code: 'INVALID_JSON',
        message: '请求体 JSON 格式不正确，请检查输入内容',
      });
    }

    if (fastifyErr.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.code(413).send({
        code: 'PAYLOAD_TOO_LARGE',
        message: '请求体过大，已超出服务端允许限制',
      });
    }

    if (typeof fastifyErr.statusCode === 'number' && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply.code(fastifyErr.statusCode).send({
        code: fastifyErr.code || 'BAD_REQUEST',
        message: fastifyErr.message || '请求参数无效',
      });
    }

    const message = error instanceof Error ? error.message : '服务器内部错误';
    if (
      message.includes('TOTP') ||
      message.includes('Base32') ||
      message.includes('otpauth://') ||
      message.includes('不能为空') ||
      message.includes('格式无效')
    ) {
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message,
      });
    }

    if (
      message.startsWith('主号不存在') ||
      message.startsWith('账号不存在') ||
      message.startsWith('未找到') ||
      message.startsWith('任务不存在')
    ) {
      return reply.code(404).send({
        code: 'NOT_FOUND',
        message,
      });
    }

    request.log.error({ err: error }, 'Unhandled server error');
    return reply.code(500).send({
      code: 'INTERNAL_ERROR',
      message: message || '服务器内部错误，请稍后重试',
    });
  });

  // Health endpoint
  app.get('/api/health', async (): Promise<HealthResponse> => {
    let dbReady = false;
    try {
      getDb();
      dbReady = true;
    } catch {
      dbReady = false;
    }

    return {
      ok: true,
      status: 'ok',
      version: appVersion,
      timestamp: new Date().toISOString(),
      dbReady,
      edgeAvailable: detectEdgeAvailable(),
    };
  });

  // Register API route plugins
  await app.register(accountRoutes);
  await app.register(memberRoutes);
  await app.register(automationRoutes);
  await app.register(backupRoutes);

  // Serve built frontend static assets when web/dist exists
  if (hasWebDist) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: true,
      index: ['index.html'],
    });
  }

  // API 404 & SPA fallback for non-/api GET routes
  app.setNotFoundHandler((request, reply) => {
    const rawPath = (request.url.split('?')[0] ?? '').trim();
    if (rawPath === '/api' || rawPath.startsWith('/api/')) {
      return reply.code(404).send({
        code: 'NOT_FOUND',
        message: `接口不存在: ${request.method} ${rawPath}`,
      });
    }

    if (hasWebDist && (request.method === 'GET' || request.method === 'HEAD')) {
      return reply.sendFile('index.html');
    }

    return reply.code(404).send({
      code: 'NOT_FOUND',
      message: '页面或资源不存在',
    });
  });

  return app;
}

export async function startServer(): Promise<FastifyInstance> {
  const host = process.env.HOST?.trim() || '127.0.0.1';
  const rawPort = process.env.PORT?.trim();
  const port = rawPort ? Number(rawPort) : 3845;
  const listenPort = Number.isFinite(port) && port > 0 ? Math.floor(port) : 3845;

  const app = await createServer();

  let shuttingDown = false;
  const gracefulShutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`\n[AI 席位管家] 收到 ${signal} 信号，正在优雅关闭服务与浏览器会话...`);

    try {
      await automationService.shutdown();
    } catch (err) {
      console.error('[AI 席位管家] 关闭自动化服务时出现异常:', err);
    }

    try {
      await app.close();
    } catch (err) {
      console.error('[AI 席位管家] 关闭 HTTP 服务时出现异常:', err);
    }

    try {
      closeDb();
    } catch (err) {
      console.error('[AI 席位管家] 关闭数据库连接时出现异常:', err);
    }

    process.exit(0);
  };

  process.once('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });

  await app.listen({ host, port: listenPort });
  console.log(`[AI 席位管家] 服务已启动: http://${host}:${listenPort}`);
  return app;
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('[AI 席位管家] 服务启动失败:', err);
    try {
      closeDb();
    } catch {
      // Ignore cleanup error during failed startup
    }
    process.exit(1);
  });
}
