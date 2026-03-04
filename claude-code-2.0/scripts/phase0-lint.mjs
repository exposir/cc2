/**
- [INPUT]: 依赖 claude-code-2.0 下 scripts/core/bin 目录的 Node ESM 文件
- [OUTPUT]: 对外提供 scripts/core 模块的统一语法检查能力
- [POS]: scripts 模块的 lint 入口，供 npm run lint 调用
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SCRIPTS_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname));
const PROJECT_ROOT = path.resolve(SCRIPTS_DIR, '..');
const CHECK_DIRS = [
  path.join(PROJECT_ROOT, 'scripts'),
  path.join(PROJECT_ROOT, 'core'),
  path.join(PROJECT_ROOT, 'bin'),
];

function listMjsFilesRecursive(dirPath) {
  const files = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...listMjsFilesRecursive(abs));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.mjs')) {
      files.push(abs);
    }
  }

  return files;
}

function main() {
  const files = CHECK_DIRS
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => listMjsFilesRecursive(dir));

  if (files.length === 0) {
    console.log('No .mjs scripts found.');
    return;
  }

  for (const file of files) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }

  console.log(`Syntax check passed for ${files.length} file(s).`);
}

main();
