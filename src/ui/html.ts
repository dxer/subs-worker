export const UI_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>订阅管理 · Cloudflare Workers</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<div id="boot" class="boot">加载中…</div>

<div id="login" class="auth hidden">
  <form id="loginForm" class="auth-card" autocomplete="on">
    <div class="brand-mark auth-logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5"/><path d="M12 12v9"/><path d="M12 12L4 7.5"/></svg>
    </div>
    <h1>订阅管理</h1>
    <p class="auth-sub">登录以管理订阅源与组合链接</p>
    <label class="field"><span>用户名</span>
      <input id="username" class="input" value="admin" autocomplete="username">
    </label>
    <label class="field"><span>密码</span>
      <input id="password" type="password" class="input" autocomplete="current-password">
    </label>
    <button type="submit" class="primary auth-btn">登录</button>
    <p id="loginMsg" class="msg err auth-msg"></p>
  </form>
</div>

<div id="setup" class="auth hidden">
  <form id="setupForm" class="auth-card" autocomplete="on">
    <div class="brand-mark auth-logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5"/><path d="M12 12v9"/><path d="M12 12L4 7.5"/></svg>
    </div>
    <h1>首次初始化</h1>
    <p class="auth-sub">设置管理员用户名与密码（加密保存于 D1）</p>
    <label id="setupTokenField" class="field hidden"><span>初始化口令（SETUP_TOKEN）</span>
      <input id="setupToken" type="password" class="input" autocomplete="off">
    </label>
    <label class="field"><span>用户名</span>
      <input id="setUser" class="input" value="admin" autocomplete="username">
    </label>
    <label class="field"><span>密码（至少 8 位）</span>
      <input id="setPass" type="password" class="input" autocomplete="new-password">
    </label>
    <label class="field"><span>确认密码</span>
      <input id="setPass2" type="password" class="input" autocomplete="new-password">
    </label>
    <button type="submit" class="primary auth-btn">完成设置</button>
    <p id="setupMsg" class="msg err auth-msg"></p>
  </form>
</div>

<div id="app" class="hidden">
  <div class="topbar-wrap">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5"/><path d="M12 12v9"/><path d="M12 12L4 7.5"/></svg>
        </span>
        <div>
          <h1>订阅管理</h1>
          <span class="brand-sub">Cloudflare Workers · D1</span>
        </div>
      </div>
      <nav class="nav" aria-label="主导航">
        <button id="navSubs" type="button" class="active">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/></svg>
          <span>订阅管理</span>
        </button>
        <button id="navCombos" type="button">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7"/><path d="M17.5 14v7"/></svg>
          <span>组合订阅</span>
        </button>
      </nav>
      <div class="topbar-actions">
        <span id="who" class="who"></span>
        <button id="backupBtn" type="button" class="sm btn-icon" title="备份与恢复">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          <span>备份</span>
        </button>
        <button id="passBtn" type="button" class="sm btn-icon" title="修改账号密码">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          <span>改密</span>
        </button>
        <button id="logoutBtn" type="button" class="sm btn-icon" title="退出登录">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          <span>退出</span>
        </button>
      </div>
    </header>
  </div>

  <main>
    <section class="stats-grid" aria-label="概览统计">
      <div class="stat-card">
        <span class="stat-label">订阅源</span>
        <strong id="statSources" class="stat-value">0</strong>
        <span id="statSourcesSub" class="stat-sub">本地 0 · 在线 0</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">缓存节点</span>
        <strong id="statNodes" class="stat-value">0</strong>
        <span class="stat-sub">全部订阅合计</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">组合订阅</span>
        <strong id="statCombos" class="stat-value">0</strong>
        <span id="statCombosSub" class="stat-sub">已启用 0</span>
      </div>
      <button id="statIssuesCard" type="button" class="stat-card stat-card-btn">
        <span class="stat-label">异常提醒</span>
        <strong id="statIssues" class="stat-value">0</strong>
        <span id="statIssuesSub" class="stat-sub">运行正常</span>
      </button>
    </section>

    <div id="tabSubs" class="tab-panel">
      <section class="card">
        <div class="card-head">
          <h2>订阅列表 <span id="srcCount" class="badge">0</span></h2>
          <div class="head-actions">
            <button id="refreshAllBtn" class="sm">全部刷新在线订阅</button>
            <button id="openNewSrcBtn" type="button" class="sm primary">+ 新建订阅</button>
          </div>
        </div>
        <div class="sub-filter">
          <input id="srcSearch" class="input" placeholder="搜索订阅名称或链接…">
          <select id="srcTypeFilter" class="select-sm">
            <option value="all">全部类型</option>
            <option value="local">仅本地</option>
            <option value="online">仅在线</option>
          </select>
        </div>
        <div id="srcList" class="subs"></div>
      </section>
    </div>

    <div id="tabCombos" class="tab-panel hidden">
      <section class="card">
        <div class="card-head">
          <h2>组合订阅列表 <span id="comboCount" class="badge">0</span></h2>
          <div class="head-actions">
            <button id="openNewComboBtn" type="button" class="sm primary">+ 新建组合</button>
          </div>
        </div>
        <div id="comboNewLinks" class="links"></div>
        <div id="comboList" class="subs"></div>
      </section>
    </div>
  </main>
  <div class="foot">「订阅」支持 URI/Base64/Clash YAML/sing-box JSON/Surge；「组合订阅」支持手动勾选 + 动态规则 + 改名过滤 + 自定义分流，并一键生成多格式订阅链接与二维码。</div>
</div>

<!-- 新建 / 编辑订阅弹窗 -->
<div id="srcModal" class="modal-mask hidden" role="dialog" aria-modal="true" aria-labelledby="srcFormTitle">
  <div class="modal modal-lg">
    <div class="modal-head">
      <h3 id="srcFormTitle">新建订阅</h3>
      <button type="button" id="srcModalClose" class="sm">关闭</button>
    </div>
    <div class="modal-body">
      <label class="field"><span>订阅名称</span>
        <input id="srcName" class="input" placeholder="例如：主力机场 / 自建节点">
      </label>
      <div class="toggle-type">
        <button id="typeLocal" type="button" class="tab active">本地订阅</button>
        <button id="typeOnline" type="button" class="tab">在线订阅</button>
      </div>
      <textarea id="srcText" class="textarea" placeholder="粘贴节点：vmess:// vless:// trojan:// ss:// hysteria2:// tuic:// anytls:// trusttunnel:// tt:// snell://、base64、Clash YAML、sing-box JSON 或 Surge 配置"></textarea>
      <input id="srcUrl" class="input hidden" placeholder="https://example.com/sub">
      <div id="srcPreviewBox" class="preview-box hidden"></div>
    </div>
    <div class="row modal-foot">
      <button id="srcCreate" type="button" class="primary">创建订阅</button>
      <button id="srcPreview" type="button">预览解析</button>
      <button id="srcCancel" type="button">取消</button>
      <span id="srcMsg" class="msg"></span>
    </div>
  </div>
</div>

<!-- 新建 / 编辑组合订阅弹窗 -->
<div id="comboModal" class="modal-mask hidden" role="dialog" aria-modal="true" aria-labelledby="comboFormTitle">
  <div class="modal modal-xl">
    <div class="modal-head">
      <h3 id="comboFormTitle">新建组合订阅</h3>
      <button type="button" id="comboModalClose" class="sm">关闭</button>
    </div>
    <div class="modal-body">
      <label class="field"><span>组合订阅名称</span>
        <input id="comboName" class="input" placeholder="例如：日常主力 / 仅新加坡日本">
      </label>
      <p class="picker-hint">从下方订阅中手动勾选节点（可跨多个订阅）：</p>
      <div class="picker-bar">
        <input id="pickerSearch" class="input" placeholder="搜索节点名称、地址或协议…">
        <button id="pickerExpandAll" type="button" class="sm">展开全部</button>
        <button id="pickerCollapseAll" type="button" class="sm">折叠全部</button>
      </div>
      <div id="comboPicker" class="picker"></div>
      <div class="rules-box">
        <div class="rules-head">
          <span>动态筛选规则（可选，订阅源刷新后自动按规则匹配节点）</span>
          <button type="button" id="addRuleBtn" class="sm">+ 添加筛选规则</button>
        </div>
        <div id="comboRulesBox"></div>
      </div>
      <div id="comboMissingWarn" class="warn-box hidden">
        <span id="comboMissingText"></span>
        <button id="comboCleanMissing" type="button" class="sm">清理失效节点</button>
      </div>
      <div class="row combo-opts-row">
        <label class="check-inline">
          <input id="comboDedupe" type="checkbox">
          <span>按协议+地址+端口去重</span>
        </label>
        <label class="check-inline">
          <input id="comboFilterInfo" type="checkbox">
          <span>过滤信息伪节点</span>
        </label>
        <label class="opt-inline">
          <span>排序</span>
          <select id="comboSort" class="select-sm">
            <option value="manual">默认顺序</option>
            <option value="region">按地区</option>
            <option value="name">按名称</option>
          </select>
        </label>
        <label class="opt-inline">
          <span>过期时间（可选）</span>
          <input id="comboExpires" type="datetime-local" class="input-sm">
        </label>
      </div>
      <details class="adv-details">
        <summary>高级处理（节点改名 / 自定义分流规则）</summary>
        <div class="adv-body">
          <div class="adv-head">
            <span class="muted">节点重命名规则（按顺序替换，支持正则）</span>
            <button id="addRenameBtn" type="button" class="sm">+ 添加改名规则</button>
          </div>
          <div id="comboRenameList" class="rename-list"></div>
          <label class="field"><span>自定义分流规则（每行一条 Clash 规则，Clash 原样注入，sing-box 自动转换常见规则）</span>
            <textarea id="comboCustomRules" class="textarea textarea-sm" placeholder="DOMAIN-SUFFIX,internal.example.com,DIRECT&#10;DOMAIN-KEYWORD,openai,🤖 AI服务&#10;IP-CIDR,1.2.3.4/32,REJECT,no-resolve"></textarea>
          </label>
        </div>
      </details>
      <div id="comboPreviewBox" class="preview-box hidden"></div>
    </div>
    <div class="row modal-foot">
      <button id="comboCreate" type="button" class="primary">生成组合订阅</button>
      <button id="comboPreviewBtn" type="button">预览最终节点</button>
      <button id="comboCancel" type="button">取消</button>
      <span id="comboSelCount" class="sel-count">已选 0</span>
      <span id="comboMsg" class="msg"></span>
    </div>
  </div>
</div>

<!-- 修改密码弹窗 -->
<div id="passModal" class="modal-mask hidden">
  <form id="passForm" class="modal">
    <div class="modal-head">
      <h3>修改账号密码</h3>
      <button type="button" id="passClose" class="sm">关闭</button>
    </div>
    <label class="field"><span>用户名</span>
      <input id="passUser" class="input" autocomplete="username">
    </label>
    <label class="field"><span>当前密码</span>
      <input id="oldPass" type="password" class="input" autocomplete="current-password">
    </label>
    <label class="field"><span>新密码（至少 8 位）</span>
      <input id="newPass" type="password" class="input" autocomplete="new-password">
    </label>
    <label class="field"><span>确认新密码</span>
      <input id="newPass2" type="password" class="input" autocomplete="new-password">
    </label>
    <div class="row">
      <button type="submit" class="primary">保存新密码</button>
      <span id="passMsg" class="msg"></span>
    </div>
  </form>
</div>

<!-- 备份/恢复弹窗 -->
<div id="backupModal" class="modal-mask hidden">
  <div class="modal">
    <div class="modal-head">
      <h3>备份与恢复</h3>
      <button type="button" id="backupClose" class="sm">关闭</button>
    </div>
    <div>
      <p class="muted">导出所有订阅源和组合订阅为 JSON 文件（不含登录凭据）。</p>
      <button id="exportBtn" class="primary">导出 JSON 备份</button>
    </div>
    <div class="section-sep">
      <p class="muted">从备份 JSON 文件恢复数据：</p>
      <label class="field"><span>导入模式</span>
        <select id="importMode" class="select">
          <option value="merge">合并（保留现有数据，按 ID 覆盖/新增）</option>
          <option value="replace">全量替换（清空现有订阅与组合后恢复）</option>
        </select>
      </label>
      <label class="field"><span>选择备份文件</span>
        <input id="importFile" type="file" accept=".json,application/json" class="file-input">
      </label>
      <div class="row">
        <button id="importBtn">开始导入</button>
        <span id="backupMsg" class="msg"></span>
      </div>
    </div>
  </div>
</div>

<!-- 二维码弹窗 -->
<div id="qrModal" class="modal-mask hidden">
  <div class="modal">
    <div class="modal-head">
      <h3 id="qrTitle">订阅二维码</h3>
      <button type="button" id="qrClose" class="sm">关闭</button>
    </div>
    <div class="qr-wrap">
      <img id="qrImg" class="qr-img" alt="订阅二维码">
      <input id="qrUrl" class="link-input" readonly>
      <button type="button" id="qrCopy" class="primary">复制此链接</button>
    </div>
  </div>
</div>

<!-- 访问日志弹窗 -->
<div id="logsModal" class="modal-mask hidden">
  <div class="modal modal-lg">
    <div class="modal-head">
      <h3 id="logsTitle">访问日志</h3>
      <button type="button" id="logsClose" class="sm">关闭</button>
    </div>
    <p class="muted">仅展示最近 30 条拉取记录（日志自动保留 7 天）。</p>
    <div id="logsBody" class="logs-list"></div>
  </div>
</div>

<!-- 通用确认弹窗 -->
<div id="confirmModal" class="modal-mask hidden">
  <div class="modal modal-sm">
    <div class="modal-head">
      <h3 id="confirmTitle">请确认</h3>
    </div>
    <p id="confirmText" class="confirm-text"></p>
    <div class="confirm-actions">
      <button type="button" id="confirmCancelBtn">取消</button>
      <button type="button" id="confirmOkBtn" class="primary">确定</button>
    </div>
  </div>
</div>

<div id="toast" class="toast hidden"></div>
<script src="/app.js"></script>
</body>
</html>`;
