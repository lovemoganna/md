# 墨韵

面向微信公众号的 Markdown 写作与排版工作台。支持实时校样、组件样式、文稿独立排版、公众号富文本复制和离线 HTML 导出。

[打开在线工作台](https://lovemoganna.github.io/md/)

## 本地运行

```sh
npm ci
npm run dev
```

`npm test` 运行渲染回归和设计令牌检查，并在本机装有 Chrome 或 Firefox 时检查分页、PDF 文字层和多图文章的连续导出（发布流程设置 `PAGE_LAYOUT_TEST=1`，要求两种浏览器都运行），`npm run build` 生成静态站点。向主分支推送通过测试的版本后，GitHub Actions 会发布到 GitHub Pages。

修改界面前先看 [DESIGN.md](DESIGN.md)。构建后运行 `npm run audit:ui`，会用本机 Chrome 检查各个界面状态。

草稿和样式保存在当前浏览器内。各浏览器、设备及本地和线上地址使用各自的存储，可通过 Markdown 和样式 JSON 迁移内容。
