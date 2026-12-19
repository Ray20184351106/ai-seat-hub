import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { BackupPayloadDTO } from '@shared/types';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/useToast';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

export function BackupModal({ open, onClose, onImported }: BackupModalProps) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [parsedPayload, setParsedPayload] = useState<BackupPayloadDTO | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  if (!open) return null;

  const resetImportState = () => {
    setSelectedFileName(null);
    setParsedPayload(null);
    setParseError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetImportState();
    onClose();
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const payload = await api.exportBackup();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const filename = `ai-seat-hub-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;

      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);

      toast.success(
        '备份文件已导出',
        `共 ${payload.accounts.length} 个账号，已下载为 ${filename}`,
      );
    } catch (err) {
      toast.error('导出备份失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setParseError(null);
    setParsedPayload(null);

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BackupPayloadDTO>;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.accounts)) {
        setParseError('文件格式不正确：缺少 version: 1 或 accounts 数组。');
        return;
      }
      setParsedPayload(parsed as BackupPayloadDTO);
    } catch {
      setParseError('无法解析该 JSON 文件，请确认选择的是本平台导出的备份文件。');
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedPayload) return;
    setImporting(true);
    try {
      const result = await api.importBackup(parsedPayload);
      toast.success(
        '备份恢复成功',
        `已导入 ${result.importedAccounts} 个账号、${result.importedMembers} 条成员台账`,
      );
      onImported();
      handleClose();
    } catch (err) {
      toast.error('导入备份失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setImporting(false);
    }
  };

  const previewMemberCount = parsedPayload
    ? parsedPayload.accounts.reduce((sum, acc) => sum + (acc.members?.length ?? 0), 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={handleClose}
    >
      <div
        className="animate-modal-in w-full max-w-lg rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <FileJson className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                数据备份与跨机迁移
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                导出或恢复全部账号凭证、2FA 密钥与车队成员台账
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* 导出区 */}
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  导出完整 JSON 备份
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  导出文件支持在新电脑导入并自动用新密钥重新加密入库。
                </p>
              </div>
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>立即导出</span>
              </button>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>安全提示：导出的 JSON 包含明文密码与 2FA 密钥，请妥善保存在加密盘或私有目录，勿上传公开网盘。</span>
            </div>
          </div>

          {/* 导入区 */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              从 JSON 备份恢复导入
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              相同 ID 或邮箱的记录将安全合并更新，并自动用本机密钥重新加密存储。
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-4 py-5 text-center transition-colors hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-slate-700 dark:bg-slate-800/40 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-500/10"
            >
              <Upload className="h-5 w-5 text-slate-400" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {selectedFileName ? `已选择：${selectedFileName}` : '点击选择 JSON 备份文件'}
              </span>
              <span className="text-[11px] text-slate-400">支持本平台导出的 version 1 备份</span>
            </button>

            {parseError && (
              <p className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
                {parseError}
              </p>
            )}

            {parsedPayload && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2.5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    校验通过：含 <strong className="tabular-nums">{parsedPayload.accounts.length}</strong> 个账号、
                    <strong className="tabular-nums">{previewMemberCount}</strong> 条成员台账
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={importing}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
                >
                  {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>确认导入</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
