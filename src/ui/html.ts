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
    <h1>订阅管理</h1>
    <p class="auth-sub">请登录后管理你的订阅</p>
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
    <h1>初始化</h1>
    <p class="auth-sub">首次使用，请设置用户名和密码</p>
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
  <header>
    <h1>订阅管理 <span>Cloudflare Workers</span></h1>
    <span id="who" class="who"></span>
    <button id="backupBtn" class="sm">备份/恢复</button>
    <button id="passBtn" class="sm">改密</button>
    <button id="logoutBtn" class="sm">退出登录</button>
  </header>
  <nav class="nav">
    <button id="navSubs" class="active">订阅管理</button>
    <button id="navCombos">组合订阅</button>
  </nav>
  <main>
    <div id="tabSubs">
      <section class="card">
        <h2 id="srcFormTitle">新建订阅</h2>
        <input id="srcName" class="input" placeholder="订阅名称">
        <div class="toggle-type">
          <button id="typeLocal" class="tab active">本地订阅</button>
          <button id="typeOnline" class="tab">在线订阅</button>
        </div>
        <textarea id="srcText" class="textarea" placeholder="粘贴节点：vmess:// vless:// trojan:// ss:// hysteria2:// tuic:// anytls://、base64 或 Clash YAML"></textarea>
        <input id="srcUrl" class="input hidden" placeholder="https://example.com/sub">
        <div class="row">
          <button id="srcCreate" class="primary">创建订阅</button>
          <button id="srcPreview">预览解析</button>
          <button id="srcCancel" class="hidden">取消编辑</button>
          <span id="srcMsg" class="msg"></span>
        </div>
        <div id="srcPreviewBox" class="preview-box hidden"></div>
      </section>
      <section class="card">
        <div class="card-head">
          <h2>订阅列表 <span id="srcCount" class="badge">0</span></h2>
          <button id="refreshAllBtn" class="sm">全部刷新在线订阅</button>
        </div>
        <div id="srcList" class="subs"></div>
      </section>
    </div>

    <div id="tabCombos" class="hidden">
      <section class="card">
        <h2 id="comboFormTitle">新建组合订阅</h2>
        <input id="comboName" class="input" placeholder="组合订阅名称">
        <p class="picker-hint">从下方订阅中手动勾选节点（可跨多个订阅）：</p>
        <div class="picker-bar">
          <input id="pickerSearch" class="input" placeholder="搜索节点名称、地址或协议…">
          <button id="pickerExpandAll" class="sm">展开全部</button>
          <button id="pickerCollapseAll" class="sm">折叠全部</button>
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
          <button id="comboCleanMissing" class="sm">清理失效节点</button>
        </div>
        <div class="row">
          <button id="comboCreate" class="primary">生成组合订阅</button>
          <button id="comboCancel" class="hidden">取消编辑</button>
          <label class="check-inline">
            <input id="comboDedupe" type="checkbox">
            <span>按协议+地址+端口去重</span>
          </label>
          <span id="comboSelCount" class="sel-count">已选 0</span>
          <span id="comboMsg" class="msg"></span>
        </div>
        <div id="comboNewLinks" class="links"></div>
      </section>
      <section class="card">
        <h2>组合订阅列表 <span id="comboCount" class="badge">0</span></h2>
        <div id="comboList" class="subs"></div>
      </section>
    </div>
  </main>
  <div class="foot">「订阅」支持 URI/Base64/Clash YAML；「组合订阅」支持手动勾选 + 动态规则筛选，并一键生成多格式订阅链接与二维码。</div>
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
    <div class="section-sep">
      <p class="muted">旧版 KV 数据迁移：如已绑定旧 KV（LEGACY_KV），可把旧订阅源、组合订阅与遗留链接一次性迁入当前数据库（可重复执行）。</p>
      <div class="row">
        <button id="migrateKvBtn" type="button">从旧 KV 迁移</button>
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

<div id="toast" class="toast hidden"></div>
<script src="/app.js"></script>
</body>
</html>`;
