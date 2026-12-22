# Helo · 我的旅途，和蒲公英的约定

这个博客的文章和站点文字都放在源码里，改完提交到 GitHub 就会自动发布。

## 文章在哪

文章在 `content/posts/` 里，一篇一个 `.md` 文件（例如 `content/posts/first-post.md`）。用任何文本编辑器打开就能改。

- 文件开头是 `---` 包起来的设置：`title`（标题）、`date`（发布时间，写完整时区和时分秒，如 `2025-02-23T21:43:51+09:00`）、`updated`（修改时间）、`category`（分类）、`tags`（标签列表）、`slug`（文章网址路径，旧文章不要改，否则链接会变）、`cover`（封面图路径）。也可以加一行 `excerpt` 自定义摘要。
- 正文是普通 Markdown：`#` 标题、`**粗体**`、`-` 列表、`>` 引用、`[文字](网址)` 链接、`![说明](/blog/...)` 图片、三个反引号代码块；公式用 `$...$`（行内）和 `$$...$$`（单独一块）。
- 写新文章：复制一篇已有的 `.md`，改文件名和开头设置（尤其是 `slug` 不能和别的文章重复），再改正文即可。
- 图片放 `content/images/`，按原来的网址路径存放，例如正文写 `![说明](/blog/2025/02/23/test/q1.png)`，图片就放在 `content/images/2025/02/23/test/q1.png`。

## 站点文字在哪

首页大标题、副标题、按钮文字、导航、关于页正文、友人页、链接页、页脚句子、联系方式和版权说明都在 `content/site.yml`。每一项上面都有一行中文注释说明它显示在哪里，直接改冒号后面的文字即可。

## 发布流程

1. 在 GitHub 网页上把改好的文件提交到 `source` 分支（也可以让维护者在 Actions 页面手动运行 `publish`）。
2. GitHub 会自动安装依赖、构建网站、运行检查和测试。
3. 全部通过后，网站内容会自动发布到 `main` 分支，稍等片刻刷新 https://m-cafe.github.io/blog/ 就能看到。任何一步失败都不会发布，可以在 Actions 里查看原因。

本地开发需要 Node 24 和 pnpm 11：`pnpm install --frozen-lockfile`、`pnpm build`、`pnpm test`、`pnpm test:game`、`pnpm preview`。

写作页端到端测试（本地假 GitHub API + Playwright，不联网、不用真令牌）：先运行 `node tools/build.mjs`，再运行 `node tests/write-e2e.mjs`。
