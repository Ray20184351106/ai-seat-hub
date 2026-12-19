# AI 席位管家 (AI Seat Hub)

面向本地 Windows 环境的 ChatGPT & Google/Gemini 账号库、Team 席位与 Google 家庭组席位统一管理平台。

## 核心功能

- **多平台账号安全保管**：统一管理 ChatGPT（Team / Plus / Pro / Free）与 Google/Gemini（Google One 家庭组 / 独立 Gemini / Workspace）账号；密码与 2FA TOTP 密钥使用本地 `AES-256-GCM` 加密存储，密钥仅保留于本机 `data/secret.key`。
- **内置 2FA 验证码**：支持直接粘贴 Base32 密钥或 `otpauth://totp/...` 链接，实时生成 6 位 RFC 6238 动态验证码与剩余倒计时。
- **席位与客户台账融合**：每个 Team / 家庭组主号关联成员席位表，支持记录客户昵称、联系方式、成员到期日与费用备注；同步官方成员状态时严格保留本地客户备注字段。
- **智能配额与防超额邀请**：根据剩余空位、主号到期时间与浏览器会话状态自动推荐最佳主号，支持防超额拦截、批量手动登记或 Playwright 自动邀请。
- **半自动 Edge 浏览器接管**：每个主号独立持久化 `data/profiles/` 配置目录，调用本机 Microsoft Edge 浏览器完成登录、成员同步、发邀请、撤销邀请与移除成员；遇到人机验证或二次验证时暂停等待人工确认后继续。
- **便携备份与恢复**：支持一键导出/导入加密凭据解密后的 JSON 便携备份，导入时自动使用本机密钥重新加密。

## 环境要求

- Windows 10 / 11
- Node.js 24+（原生内置 `node:sqlite`，无需额外编译工具）
- Microsoft Edge 浏览器（用于自动化接管功能）

## 快速启动

### 方式一：双击一键启动（推荐）

直接双击项目根目录的 `启动平台.bat`，脚本会自动检查依赖与构建产物、启动本地服务（默认端口 `3845`）并自动打开浏览器访问 `http://127.0.0.1:3845`。

### 方式二：命令行启动

```powershell
# 1. 安装依赖
npm install
npm --prefix web install

# 2. 构建前后端
npm run build

# 3. 启动生产服务
npm run start
```

### 开发调试模式

```powershell
# 同时启动后端（3845）与前端热更新（5173，已代理 /api）
npm run dev
```

## 数据与隐私说明

- 所有数据库文件（`data/ai-seat-hub.db`）、本地加密主密钥（`data/secret.key`）以及各账号独立 Edge 会话目录（`data/profiles/`）均仅保存在本机 `data/` 目录，不会被上传至任何远程服务器。
- 请妥善保管 `data/secret.key` 或定期使用页面内的导出备份功能；如丢失 `secret.key`，已加密的密码与 2FA 密钥将无法解密。
