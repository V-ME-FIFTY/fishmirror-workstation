# 鱼与墨镜工作站 — PC 桌面版 (.exe) & 安卓手机版 (.apk) 打包说明

## 方式一：零配置云端免费编译（推荐，无需本地装 Android Studio）
1. 在 GitHub 新建一个仓库（公开或私有均可），把本压缩包解压后的所有文件上传到 `main` 分支。
2. 进入仓库顶部的 **Actions** 标签页，等待 `Build PC (.exe) & Android (.apk)` 自动运行完成（约 5 分钟）。
3. 在构建结果的 **Artifacts** 里直接下载：
   - `yuyumojing-windows-exe`（Windows 桌面安装程序 `.exe`）
   - `yuyumojing-android-apk`（安卓手机安装包 `.apk`）

## 方式二：本地命令行编译
- **PC 桌面版**：安装 Node.js 20+ 后执行 `npm install && npm run build:win`（或 `npm run build:mac`）。
- **Android APK**：安装 Node.js 20+、JDK 17 与 Android SDK 后执行：
  `npm install && npx cap add android && npx cap sync android && cd android && ./gradlew assembleDebug`
