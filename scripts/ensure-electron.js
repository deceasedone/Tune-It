// npm doesn't run install scripts for git dependencies, so the castLabs Electron
// binary is never downloaded. Run its installer when the binary is missing.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.join(__dirname, '..', 'node_modules', 'electron');
if (fs.existsSync(path.join(dir, 'install.js')) && !fs.existsSync(path.join(dir, 'path.txt'))) {
  console.log('[tune-it] downloading Electron binary…');
  execFileSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit' });
}
