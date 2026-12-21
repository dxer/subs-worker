# subs-worker

[![CI](https://github.com/dxer/subs-worker/actions/workflows/ci.yml/badge.svg)](https://github.com/dxer/subs-worker/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/dxer/subs-worker)](https://github.com/dxer/subs-worker/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

基于 **Cloudflare Workers + D1** 的轻量级、零运行时依赖自托管代理订阅管理服务。

提供单用户 Web 管理台，支持多种常见协议与订阅源的导入、动态筛选组合、伪节点过滤、批量改名、自定义分流规则，并一键生成 **Base64 / Clash (Mihomo) / Clash Provider / sing-box 1.12+** 订阅链接与二维码。

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/dxer/subs-worker)

---

## 核心特性

- **零运行时依赖**：单文件 ESM 打包（当前 `dist/worker.js` 约 `237 KB`），既可 `wrangler deploy`，也可直接粘贴到 Cloudflare 控制台部署。
- **D1 强一致存储（Schema v3）**：首次访问自动幂等建表，无需手动执行 SQL；自带 7 天 Time Travel 兜底与 JSON 一键备份/恢复。
- **多源聚合与动态规则**：
  - 支持本地节点与在线订阅源（记录上游 `Subscription-Userinfo` 流量/到期信息并自动透传）。
  - 支持手动勾选（含协议+地址+端口指纹回退匹配）与动态规则（按源、协议、包含/排除关键词自动匹配）。
  - 支持跨源去重、按源前缀、伪节点过滤、文本/正则批量改名（含危险正则拦截）、地区/名称排序、自定义分流规则。
  - 支持组合启用/暂停、重置链接、过期时间、访问计数与最近 7 天访问日志。
- **防 DNS 泄露与国内可达规则**：
  - Clash / Mihomo 与 sing-box 1.12+ 默认使用 `MetaCubeX/meta-rules-dat` 二进制规则集（`.mrs` / `.srs`），支持 `testingcf.jsdelivr.net`（默认）、`ghfast.top` 与 Worker 自建缓存代理（`?mirror=self`）。
  - 支持 `?rules=lite` 纯内嵌规则模式、可选 `?groups=region` 自动地区测速组与 `?adblock=1` 去广告。
- **安全加固**：
  - 单用户首次访问自助初始化（原子写入），密码使用 **PBKDF2-SHA256（100,000 次迭代）+ 随机盐**，支持可选 `SETUP_TOKEN`。
  - 会话 Cookie（`HttpOnly`）与 `Bearer` 会话令牌存 D1，登出立即吊销、改密吊销全部会话。
  - 登录/初始化使用 D1 原子计数限流，防并发爆破。
  - 在线订阅拉取与规则代理均做 SSRF 防护（拦截私网/保留/IPv4-mapped IPv6 地址，重定向逐跳校验）。
  - 严格 CSP（`script-src 'self'; style-src 'self'`，无内联脚本与样式）与 500 错误脱敏。
- **前端体验**：
  - 列表第一屏直出，新建/编辑通过弹窗完成（未保存关闭提醒、`Escape` 键与滚动锁）。
  - 支持浅色/暗色主题自动跟随系统、移动端响应式布局、内置零依赖 SVG 二维码生成、记忆常用订阅格式与参数。

---

## 协议与格式兼容性

### 输入格式

| 格式 | 支持情况 |
|---|---|
| URI 列表 / Base64 | `vmess` / `vless` / `trojan` / `ss` / `hysteria2`(`hy2`) / `tuic` / `anytls` / `trusttunnel`(`tt`) / `snell` |
| Clash YAML / JSON | `proxies:` 块状与行内写法（含 `xhttp-opts`、`obfs-opts`、Hysteria2 端口跳跃、WS Early Data、SS `shadow-tls`） |
| sing-box JSON | `outbounds` 数组（自动跳过 `direct`/`block`/`dns`/`selector`/`urltest`） |
| Surge 配置 | `[Proxy]` 段落或直接行文本（支持 `snell`、`ss`、`vmess`、`trojan`、`hysteria2`、`tuic`） |

### 输出格式与已知限制

| 协议 | Base64 | Clash / Mihomo | Clash Provider | sing-box 1.12+ |
|---|---|---|---|---|
| `vmess` / `vless` / `trojan` / `ss` | 支持 | 支持 | 支持 | 支持 |
| `hysteria2` | 支持 | 支持（含端口跳跃 `ports` 与 `hop-interval`） | 支持 | 支持（`server_ports` 冒号格式；不输出 `hop_interval_max`） |
| `tuic` | 支持 | 支持 | 支持 | 支持（含 `disable_sni`、`zero_rtt_handshake`） |
| `anytls` | 支持 | 支持 | 支持 | 支持 |
| `trusttunnel` | 支持 | 支持（含 QUIC/BBR 参数） | 支持 | 部分（依赖第三方 fork，上游原生不支持） |
| `snell` | 支持 | 支持（v1–v6，v1/v2 自动省略 `udp`） | 支持 | 部分（原生仅 v4/v6，v5 按 v4 映射，仅 `http` 混淆） |
| `xhttp` 传输 | 支持 | 支持（Mihomo `xhttp-opts`） | 支持 | 部分（依赖第三方 fork，上游原生不支持） |

> 说明：SS 的 `shadow-tls` 插件仅在 Clash 输出中生成；QUIC 协议（`hysteria2`/`tuic`）在 sing-box 中自动禁用 `uTLS`；`certificate_public_key_sha256` 仅输出合法 Base64 32 字节哈希。

---

## 快速部署

### 方式一：Wrangler CLI 部署（推荐）

需要 Node.js 22+ 与 Cloudflare 账号：

```bash
git clone https://github.com/dxer/subs-worker.git
cd subs-worker
npm install

# 1. 创建 D1 数据库
npx wrangler d1 create subs-db

# 2. 将输出的 database_id 填入 wrangler.toml 的 [[d1_databases]] 中

# 3. （可选）设置首次初始化保护口令，防止部署后到首次访问期间被抢注
npx wrangler secret put SETUP_TOKEN

# 4. 部署
npx wrangler deploy
```

### 方式二：Cloudflare 控制台部署

1. 进入 **Storage & Databases → D1 SQL Database**，创建一个数据库（例如 `subs-db`）。
2. 进入 **Workers & Pages**，创建一个 Worker。
3. 在 Worker 的 **Settings → Bindings** 中添加 **D1 Database** 绑定：
   - **Variable name**：必须为 `SUBS`
   - **D1 database**：选择第 1 步创建的数据库
4. 将本地构建的 `dist/worker.js`（运行 `npm run bundle` 生成，或从 [GitHub Releases](https://github.com/dxer/subs-worker/releases) 下载）完整粘贴到 Worker 的 **Edit code** 中并部署。
5. （可选）在 **Settings → Variables and Secrets** 中添加 Secret `SETUP_TOKEN`。

> 部署后请**尽快打开站点完成首次初始化**。表结构会在第一次请求时自动创建（等价于 `migrations/0001_init.sql`）。

### 启用定时自动刷新与日志清理

取消 `wrangler.toml` 末尾的注释后重新部署即可（默认示例为每 6 小时刷新一次在线订阅，并清理过期会话、限流记录与 7 天前访问日志）：

```toml
[triggers]
crons = ["0 */6 * * *"]
```

---

## 订阅链接与参数

基础地址：

```text
https://<你的域名>/sub/<combo-id>
```

未指定 `target` 时会按请求 `User-Agent` 自动识别：`clash` / `mihomo` / `stash` / `karing` → `clash`，`sing-box` / `singbox` → `singbox`，其余 → `base64`。

| 参数 | 可选值 | 说明 |
|---|---|---|
| `target` | `base64` / `clash` / `clash-provider` / `singbox` / `singbox-outbounds` | 输出格式（也支持路径后缀，如 `/sub/<id>/clash`） |
| `rules` | `full`（默认） / `lite` | `full` 使用在线 `.mrs`/`.srs` 规则集；`lite` 纯内嵌规则，不依赖外部规则源 |
| `mirror` | `jsdelivr`（默认） / `ghfast` / `self` | `full` 规则源镜像；`self` 走当前 Worker 的 `/rules/...` 边缘缓存代理 |
| `groups` | `default`（默认） / `region` | Clash 是否按地区自动生成 `url-test` 测速组（AI 组优先非香港） |
| `adblock` | `0`（默认） / `1` | `full` 模式下启用 `category-ads-all` 广告拦截 |
| `tun` | `1`（默认） / `0` | sing-box 是否包含 TUN 入站与 Fake-IP DNS |

响应头包含 `ETag`（支持 `304 Not Modified`）、`profile-title`、`profile-update-interval`、`Content-Disposition`，以及在关联在线订阅有流量数据时透传 `Subscription-Userinfo`。

---

## 常用运维

### 忘记密码重置

由于 `sources` 与 `combos` 对 `users(id)` 设置了 `ON DELETE CASCADE`，**请勿直接执行 `DELETE FROM users`**（会级联清空关联的订阅源与组合订阅）。

如需重置密码且保留订阅数据：
1. 推荐平时在管理台「备份 → 导出 JSON 备份」留存配置。
2. 如已忘记密码，可在 D1 中通过 `UPDATE users SET salt = ..., hash = ..., iterations = 100000 WHERE id = 1;` 替换 PBKDF2-SHA256 哈希，或使用 Cloudflare D1 的 **Time Travel** 恢复。

### 本地开发与测试

```bash
# 运行类型检查
npm run typecheck

# 运行测试（基于 Node 22 内置 node:sqlite 模拟 D1）
npm test

# 构建单文件压缩产物 dist/worker.js
npm run bundle && node --check dist/worker.js

# 本地启动 Wrangler 开发服务
npm run dev
```

---

## 目录结构

```text
src/
  index.ts            # Worker 入口与 API 路由分发
  db.ts               # D1 schema (v3) 与自动幂等建表/升级
  auth.ts             # 单用户认证、PBKDF2 哈希与会话管理
  security.ts         # SSRF 防护、D1 原子限流、安全响应头与远端拉取
  store.ts            # D1 数据存取、组合解析、地区识别与访问日志
  types.ts            # TypeScript 类型定义
  parse.ts            # URI / Base64 解析与统一入口
  clash-parse.ts      # Clash YAML/JSON 输入解析
  surge-parse.ts      # Surge 配置输入解析
  singbox-parse.ts    # sing-box JSON outbounds 输入解析
  node-transforms.ts  # 伪节点过滤、改名规则、自定义规则转换与响应头清洗
  generate/           # Clash / sing-box / Base64 / YAML 生成器
  routes/             # 订阅输出、规则代理、批量刷新与 HTTP 工具
  ui/                 # 无内联脚本的 HTML / CSS / JS 与 SVG 二维码模块
migrations/           # D1 SQL 迁移脚本参考（与 src/db.ts 保持一致）
tests/                # 单元/集成测试与 node:sqlite D1 适配层
```

---

## 安全与免责声明

- 安全模型与漏洞上报请查阅 [SECURITY.md](SECURITY.md)。
- 贡献代码与提交规范请查阅 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 本项目仅供个人学习、合法网络调试与自建服务配置管理使用，请勿用于任何违反当地法律法规或服务条款的用途。

## License

[MIT](LICENSE)
