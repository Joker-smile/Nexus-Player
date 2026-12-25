/**
 * electron-builder afterPack 钩子：裁剪 Electron 语言包。
 *
 * 不使用内置的 electronLanguages 配置，因为它在解压后立即 unlink，
 * 在 Windows 上容易被 Defender / 搜索索引服务锁住并抛出 EBUSY。
 * 放到 afterPack 阶段清理，并利用 rmSync 的重试机制，稳定得多。
 */
const fs = require('fs');
const path = require('path');

const KEEP = new Set(['zh-CN.pak', 'en-US.pak', 'en-GB.pak']);

exports.default = async function afterPack(context) {
  const localesDir = path.join(context.appOutDir, 'locales');
  if (!fs.existsSync(localesDir)) return;

  let removed = 0;
  for (const file of fs.readdirSync(localesDir)) {
    if (!file.endsWith('.pak') || KEEP.has(file)) continue;
    try {
      fs.rmSync(path.join(localesDir, file), {
        force: true,
        maxRetries: 10,
        retryDelay: 250,
      });
      removed++;
    } catch (e) {
      console.warn(`[afterPack] 跳过被占用的语言包 ${file}: ${e.message}`);
    }
  }
  console.log(`[afterPack] 已裁剪 ${removed} 个未使用语言包`);
};
