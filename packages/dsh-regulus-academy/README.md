# dsh-regulus-academy

Regulus 的学习方法作为 DeepSeek Harness 插件：左侧课程页，右侧当前节点，教学发生在专属学习工作区的主对话里。

四门内置课来自仓库的 `regulus-coach/`（构建时由 `scripts/sync-assets.mjs` 拷入 `assets/`）。进度写在 `$DSH_HOME/regulus-academy/state.json`。

```bash
pnpm install --ignore-workspace
pnpm test
pnpm build
dsh plugin --profile regulus-dev add .
```

只在学习工作区的会话里注册 `regulus_open_node`、`regulus_submit_exercise`、`regulus_submit_grade`、`regulus_back_to_explain`、`regulus_status`。
