import type { FastifyPluginAsync } from 'fastify';
import type { BackupPayloadDTO, ImportBackupResult } from '../../shared/types.js';
import { exportBackup, importBackup } from '../db/database.js';
import { HttpError } from './httpError.js';

export const backupRoutes: FastifyPluginAsync = async (app) => {
  // Export decrypted portable JSON backup
  app.get('/api/backup/export', async (_request, reply): Promise<BackupPayloadDTO> => {
    reply.header('Cache-Control', 'no-store');
    return exportBackup();
  });

  // Import JSON backup and re-encrypt credentials with local master key
  app.post<{ Body: BackupPayloadDTO }>(
    '/api/backup/import',
    async (request): Promise<ImportBackupResult> => {
      const payload = request.body;
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.accounts)) {
        throw new HttpError(400, '备份文件格式无效：缺少 accounts 数组', 'INVALID_BACKUP_PAYLOAD');
      }

      try {
        return importBackup(payload);
      } catch (err) {
        const message = err instanceof Error ? err.message : '导入备份失败';
        throw new HttpError(400, message, 'BACKUP_IMPORT_FAILED');
      }
    },
  );
};
