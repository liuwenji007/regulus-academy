# dsh-regulus-academy

Regulus Academy 的本机完整产品，作为 DeepSeek Harness 插件运行。左侧打开「Regulus 学习」后，可以走原产品的同一套流程：画像、建课、导入、学习路径、星图、教练讲练、点亮、笔记、划词助教和行动助手。

模型使用 DSH 当前选中的模型。数据写在 `$DSH_HOME/regulus-academy/academy.db`。

```bash
pnpm install --ignore-workspace
pnpm test
pnpm build
dsh plugin --profile desktop add .
```

桌面端安装后需完全退出并重新打开 DeepSeek Harness。

内置课来自仓库的 `regulus-coach/`，构建时由 `scripts/sync-assets.mjs` 拷入 `assets/`。
