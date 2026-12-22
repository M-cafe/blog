# AGENTS.md：给 AI 助手的项目说明

这是 helo 的个人博客，网址是 https://m-cafe.github.io/blog/ 。作者不写代码，用中文和你交流。回答要用中文，说人话，不要让作者自己敲命令。

## 结构

- 本仓库是 `M-cafe/blog`，有两个分支：
  - **`source`**：源码，你只在这个分支上工作。
  - **`main`**：生成好的网站，由 GitHub Actions 自动写入。**不要手动改，也不要推送到 main。**
- 往 `source` 推送后，`.github/workflows/publish.yml` 按顺序执行：`pnpm install --frozen-lockfile` → `pnpm build` → `node tools/check.mjs` → `node tests/run-all.mjs`。全部通过后把 `dist/` 提交到 `main`，GitHub Pages 随后上线。任何一步失败，网站都保持原样。
- 网站挂在 `/blog/` 路径下，所有站内链接和图片路径都以 `/blog/` 开头。

## 文件地图

| 路径 | 内容 |
| --- | --- |
| `content/posts/*.md` | 文章。YAML front matter：`title` `date` `updated` `category` `tags` `slug` `cover`，可选 `excerpt`。`slug` 决定网址，已有文章不要改 |
| `content/site.yml` | 全站界面文字，每项上方有中文注释。改界面文字优先改这里，不要改模板 |
| `content/images/` | 图片。`/blog/2025/02/23/x/q1.png` 对应 `content/images/2025/02/23/x/q1.png` |
| `theme/render.mjs` | 所有页面的 HTML 模板 |
| `theme/markdown.mjs` | Markdown 和 KaTeX 渲染，构建和写作页预览共用 |
| `theme/public/` | `site.css`；`site.js` 负责头像晃动、"随便翻翻"等动效；以及字体 |
| `theme/write/` | 写作页 `/blog/write/`：浏览器里编辑，然后通过 GitHub API 提交到 `source` |
| `interact.js` | 普通页面的交互：搜索、图片灯箱等 |
| `game/` | 小游戏《借风》，构建时原样复制到 `/blog/vega/` |
| `tools/build.mjs` | 构建脚本，输出到 `dist/`。每次构建都会从 `theme/fonts-src/` 重新生成中文字体子集 |
| `tools/content.mjs` | 读取并校验文章和 site.yml |
| `tools/check.mjs` | 发布前检查：页面结构、公式、链接、CSP、隐私 |
| `tests/` | `run-all.mjs` 是游戏和单元测试，CI 会跑；`write-e2e.mjs` 是写作页测试，CI 不跑 |

## 常用命令

需要 Node 24+；pnpm 用 `npx -y pnpm@11.29.1` 调用。

```
npx -y pnpm@11.29.1 install --frozen-lockfile
npx -y pnpm@11.29.1 build     # 生成 dist/
node tools/check.mjs          # 发布检查，必须通过
node tests/run-all.mjs        # 游戏/单元测试，必须通过
node tools/preview.mjs        # 本地预览 http://127.0.0.1:4173/blog/
node tests/write-e2e.mjs      # 改了 theme/write/ 时跑（Playwright，假 GitHub API，不联网）
node tools/browser.mjs        # 改了样式/布局时跑，三种浏览器截图检查
```

## 规矩

1. **提交身份必须是 `helo <198033060+M-cafe@users.noreply.github.com>`。** 作者的私人邮箱不能出现在任何提交、文件或网络请求里。GitHub 开了邮箱保护（GH007），用了私人邮箱会被拒绝推送，不要想办法绕过。
2. 网站上不显示联系邮箱（`site.yml` 里 `contact.email` 留空），这是作者的决定，不要加回去。
3. 推送前在本地跑一遍 build、check、run-all，三项都通过再推送。推送后到 `gh run list --branch source` 或 Actions 页面确认 publish 成功，再告诉作者"已上线"。
4. 只改作者要求的地方。改文字时不要顺手动设计；改设计时不要改文章内容。
5. 作者可以随意改写、删除文章。`check.mjs` 只检查页面有没有生成坏，不要在里面加"内容必须和以前一样"之类的锁。`tests/fixtures/baseline.json` 是迁移时留下的底稿，只作记录。
6. 写作页的安全设计不要削弱：令牌只存在浏览器 localStorage，不要放进 URL、日志或提交；预览 iframe 保持 `sandbox=""`；CSP 只允许连接 `https://api.github.com`；开发用的假 API 开关只在 localhost 生效。
7. 设计方向：纸质、手写感，不要"AI 风"的圆角卡片和框框。动效要克制，并且照顾 `prefers-reduced-motion`。
8. 不要提交 `dist/`、`node_modules/`、令牌、`.env` 或调试日志。
9. 提交信息用中文，一句话说明改了什么。

## 常见情况

- **作者说"推上去了但网页没变"**：先看 Actions。红叉的话，点开失败的那一步找中文报错。常见原因是公式里 `$` 不成对，或 front matter 格式坏了。
- **作者在 VS Code 里推送被拒**：通常是远端有新提交。让作者点 Sync Changes，或者你来 `git pull` 后再推送。
- **加新文章**：文件名用英文短横线，例如 `my-new-post.md`。`slug` 按 `YYYY/MM/DD/标题` 的格式写，并且不能和已有文章重复。
