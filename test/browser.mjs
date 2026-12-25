// 本机已装的 Chromium；换机器时用环境变量 CHROMIUM 指定
import { homedir } from 'node:os';
import { join } from 'node:path';
export const executablePath = process.env.CHROMIUM
  ?? join(homedir(), 'AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe');
