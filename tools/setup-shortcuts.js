/**
 * 生成桌面快捷方式（启动 / 关闭率土战报助手）
 * 运行: node tools/setup-shortcuts.js
 */
const { execSync } = require('child_process');
const path = require('path');

const root = path.dirname(__dirname); // 项目根目录
const startBat = path.join(root, '启动战报工具.bat');
const stopBat = path.join(root, '关闭战报工具.bat');

// PowerShell 脚本（中文安全：通过 Base64 UTF-16LE 传输，避免编码问题）
const ps = `
$desktop = [Environment]::GetFolderPath('Desktop')
$ws = New-Object -ComObject WScript.Shell

$s1 = $ws.CreateShortcut("$desktop\\率土战报助手 - 启动.lnk")
$s1.TargetPath = '${startBat}'
$s1.WorkingDirectory = '${root}'
$s1.IconLocation = "$env:WINDIR\\System32\\shell32.dll,44"
$s1.Description = '启动率土之滨战报小工具（服务器 + 打开浏览器）'
$s1.Save()

$s2 = $ws.CreateShortcut("$desktop\\率土战报助手 - 关闭.lnk")
$s2.TargetPath = '${stopBat}'
$s2.WorkingDirectory = '${root}'
$s2.IconLocation = "$env:WINDIR\\System32\\shell32.dll,131"
$s2.Description = '关闭率土之滨战报小工具服务器'
$s2.Save()

Write-Output 'OK'
`;

try {
  const b64 = Buffer.from(ps, 'utf16le').toString('base64');
  execSync(
    `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${b64}`,
    { stdio: 'inherit' }
  );
  console.log('桌面快捷方式创建成功');
} catch (e) {
  console.error('创建失败:', e.message);
  process.exit(1);
}
