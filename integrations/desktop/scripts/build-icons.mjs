// 从桌面端共用的 SVG 生成原生图标。运行 node scripts/build-icons.mjs。
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = resolve(import.meta.dirname, '..');
const icons = join(root, 'src-tauri/icons');
const cache = join(root, 'node_modules/.tmp/modus-icons');
const input = join(cache, 'square.svg');
const cli = fileURLToPath(import.meta.resolve('@tauri-apps/cli/tauri.js'));
const source = readFileSync(join(root, 'public/icons/modus-icon.svg'), 'utf8');
const svg = new JSDOM(source, { contentType: 'image/svg+xml' }).window.document.documentElement;
// Tauri 要求正方形画布。保留原始 viewBox，让渲染器等比居中。
svg.setAttribute('width', '1024');
svg.setAttribute('height', '1024');
mkdirSync(cache, { recursive: true });
writeFileSync(input, svg.outerHTML);

function render(output, sizes = []) {
  const args = sizes.flatMap(n => ['-p', String(n)]);
  execFileSync(process.execPath, [cli, 'icon', input, '--output', output, ...args], {
    cwd: root,
    stdio: 'inherit',
  });
}

if (process.argv[2] !== 'tray') {
  const bundle = join(cache, 'bundle');
  render(bundle);
  render(cache, [1024]);
  copyFileSync(join(cache, '1024x1024.png'), join(icons, 'icon-source.png'));
  // Tauri 写入 ICNS 的顺序不固定。保留 8 字节文件头，按类型排列原始图像块。
  const icns = readFileSync(join(bundle, 'icon.icns'));
  const chunks = [];
  for (let offset = 8; offset < icns.length;) {
    const size = icns.readUInt32BE(offset + 4);
    if (size < 8 || offset + size > icns.length) throw new Error('Invalid ICNS chunk');
    chunks.push(icns.subarray(offset, offset + size));
    offset += size;
  }
  writeFileSync(join(icons, 'icon.icns'), Buffer.concat([icns.subarray(0, 8), ...chunks.sort(Buffer.compare)]));
  // Tauri 还会产生 iOS / Android 子目录，只同步桌面资源。
  for (const entry of readdirSync(bundle, { withFileTypes: true })) {
    if (entry.isFile() && /\.(png|ico)$/.test(entry.name)) {
      copyFileSync(join(bundle, entry.name), join(icons, entry.name));
    }
  }
  copyFileSync(join(icons, '32x32.png'), join(root, 'public/icons/32x32.png'));
}

if (process.argv[2] !== 'app') {
  // macOS 的 icon_as_template(false) 和其他桌面平台都直接显示彩色图标。
  const sizes = [16, 20, 24, 32];
  render(cache, sizes);
  mkdirSync(join(icons, 'tray'), { recursive: true });
  for (const n of sizes) {
    const png = join(cache, `${n}x${n}.png`);
    copyFileSync(png, join(icons, `tray/tray-icon-${n}.png`));
    copyFileSync(png, join(icons, `tray/tray-icon-color-${n}.png`));
  }
}
