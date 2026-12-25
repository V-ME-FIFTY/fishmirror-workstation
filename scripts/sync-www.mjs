#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'www', 'index.txt');
const dst = path.join(root, 'www', 'index.html');

if (!fs.existsSync(src)) {
  console.error(`[sync-www] 找不到源文件: ${src}`);
  process.exit(1);
}

const content = fs.readFileSync(src);
fs.writeFileSync(dst, content);
console.log(`[sync-www] 已同步 ${src} -> ${dst} (${content.length} bytes)`);
