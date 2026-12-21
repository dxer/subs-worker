# 贡献指南 (Contributing)

感谢关注与贡献！请按以下约定进行本地开发与提交 PR。

## 环境要求

- Node.js **22+**（测试依赖内置 `node:sqlite`）
- npm

## 本地验证流程

提交 PR 前请确保以下命令全部通过：

```bash
npm run typecheck
npm test
npm run bundle
node --check dist/worker.js
```

## 开发约束

1. **保持零运行时依赖**：构建产物必须能够打包为单个 ESM 文件 `dist/worker.js`，可直接粘贴到 Cloudflare Workers 控制台。
2. **严格 CSP**：`src/ui/html.ts` 与 `src/ui/client.ts` 中不要新增内联 `<script>`、事件属性（如 `onclick=`）或内联 `style=`。
3. **协议与客户端字段**：新增或修改协议输出时，请对照官方配置规范确认字段名与兼容性，并在 `tests/worker.test.ts` 中补充对应断言。
4. **Schema 变更**：修改 `src/db.ts` 时请同步更新 `SCHEMA_VERSION`、幂等 `UPGRADE_ALTERS` 以及 `migrations/` 下对应的 SQL 文件，并补充升级测试。
5. **单用户定位**：当前架构保持单用户简洁模型，除非另有讨论，请勿引入复杂的多租户流程。
6. **脱敏示例**：提交代码、测试或 Issue 时，请使用 `example.com` 等占位域名与假凭据，切勿泄露真实节点信息。
