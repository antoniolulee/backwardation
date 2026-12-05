import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const xml = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const str = (value) => `<string>${xml(value)}</string>`;
const label = 'local.backwardation.update';

console.log(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${str(label)}
  <key>ProgramArguments</key>
  <array>
    ${[process.execPath, '--env-file-if-exists=.env', 'scripts/update.mjs'].map(str).join('\n    ')}
  </array>
  <key>WorkingDirectory</key>${str(project)}
  <key>StartCalendarInterval</key>
  <array>
    ${[1, 2, 3, 4, 5].map((day) => `<dict><key>Weekday</key><integer>${day}</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>17</integer></dict>`).join('\n    ')}
  </array>
  <key>StandardOutPath</key>${str(`${project}data/launchd.log`)}
  <key>StandardErrorPath</key>${str(`${project}data/launchd-error.log`)}
</dict>
</plist>`);
