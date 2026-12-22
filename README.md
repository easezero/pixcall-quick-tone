# Pixcall 快速调图

在 Pixcall 中右键图片，直接调整曲线、亮度与对比度、USM 锐化。三个工具可以叠加，也能单独停用。支持 JPEG、PNG 和 WebP 静态图片。

## 安装

1. 在 GitHub 点击 **Code → Download ZIP**，解压到固定位置。
2. 在 Pixcall 0.9.7 或更高版本的插件管理中加载解压后的 **dist** 文件夹。
3. 右键图片，选择 **快速调图**。

安装即用。Rust 内核已编译为 WebAssembly，内嵌在 `dist/worker.js` 中。

## 使用

- **曲线**可分别调整 RGB 和单色通道。点击曲线添加控制点，右键删点。拖动下方三角调整黑白场，双击复位。
- **预览**时按住「按住看原图」对比效果。检查锐化细节时切到 100%，拖动图片平移。
- **多图编辑**支持拖入文件或按 Ctrl+O 打开。Ctrl+W 关闭当前标签，Esc 关闭工具。
- **保存副本**将 PNG 写入素材库原图所在目录。外部文件另存时请确认目录，覆盖需要宿主提供写入权限。

覆盖会重新编码原图，可能丢失元数据、色彩配置或动画。建议先保存副本。

## 本地开发

准备 Node.js、npm 和 Rust 工具链，运行以下命令。

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build
npm test
npm run bench
```

界面测试使用模拟的 Pixcall 接口和本机 Chrome。也可以用环境变量 `TEST_CHROME` 指定 Chromium 可执行文件。

## 许可

本项目采用 [ISC 许可证](LICENSE)。插件基于 [Pixcall 官方示例](https://github.com/pixlabs/pixcall-plugin-samples) 开发，随包附有 [Pixcall SDK 许可声明](dist/THIRD-PARTY-NOTICES.txt)。
