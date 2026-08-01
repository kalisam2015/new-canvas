# Infinite Canvas Local Media（备用方案）

这是原生 FFmpeg 视频合成服务的保留源码。New Canvas 当前默认使用浏览器内置 `ffmpeg.wasm` 完成视频合并，普通用户不需要安装或启动本服务，也不需要填写 Local URL 和 Connect Token。

仅当未来需要处理浏览器内存难以承载的大文件，或需要绕过第三方素材的浏览器跨域限制时，才考虑把本服务重新接成管理员可选的降级通道。当前网页没有启用该连接入口。

## 开发运行

```powershell
npm install
npm run dev
```

当前网页不会读取服务输出的 `Local URL` 和 `Connect token`；以下命令只用于单独维护或调试这份备用服务源码。

## Windows 发布目录

```powershell
npm run package:win
```

输出位于 `release/windows-x64/`，必须同时分发：

- `InfiniteCanvasMedia.exe`
- `ffmpeg.exe`
- `使用说明.txt`

## 默认输出

- 1080×1920
- 30fps
- H.264 / yuv420p / 8Mbps
- AAC / 48kHz / 双声道 / 192kbps

## 统一旁白时间轴

- `POST /audio/timeline`：上传一条旁白音频，返回真实时长和 FFmpeg 静音区间。
- `POST /video/compose`：除 `clips` 外可附带一个 `narration` 文件和 `clipDurationsMs`。
- 旁白模式会移除片段原声，按目标时长裁剪或末帧补齐画面，再覆盖统一 AAC 旁白。

