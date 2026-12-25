#!/usr/bin/env node
/**
 * Windows 本地打包入口。
 *
 * 直接用当前 node 调用 electron-builder 的 cli.js，不经过 npx
 * （部分环境下 npx.cmd 不在 PATH，会导致打包失败）。
 *
 * 若 node_modules/electron/dist 已存在（pnpm 已下载 Electron 二进制），
 * 直接复用该目录，避免 electron-builder 解压临时目录时被杀毒软件/索引服务锁住；
 * 否则交由 electron-builder 按标准流程自行下载。
 *
 * CI 不使用本脚本（直接调用 npx electron-builder），因此 package.json 中不配置
 * electronDist，避免 GitHub Actions 上路径不存在导致打包失败。
 */
const { existsSync } = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const builderCli = require.resolve('electron-builder/cli.js');
const args = [builderCli, '--win', 'portable', 'dir'];
const electronDist = path.join(process.cwd(), 'node_modules', 'electron', 'dist');
if (existsSync(electronDist)) {
  args.push(`--config.electronDist=${electronDist}`);
}

const result = spawnSync(process.execPath, args, { stdio: 'inherit', shell: false });
if (result.error) {
  console.error('[build-win] 启动 electron-builder 失败:', result.error);
}
process.exit(result.status ?? 1);
