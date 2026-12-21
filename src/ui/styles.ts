export const UI_CSS = `:root{
  --bg:#f4f5f8;
  --topbar-bg:rgba(255,255,255,.82);
  --card:#ffffff;
  --surface:#f8f9fc;
  --surface-hover:#f1f3f9;
  --text:#181c26;
  --muted:#667085;
  --line:#e4e7ee;
  --line-strong:#d0d5df;
  --accent:#4461f2;
  --accent-d:#334fe0;
  --accent-soft:#eef1fe;
  --accent-ring:rgba(68,97,242,.18);
  --danger:#d94848;
  --danger-soft:#fef2f2;
  --danger-line:#f5caca;
  --ok:#1f945c;
  --ok-soft:#ecf9f2;
  --warn:#c46d1d;
  --warn-soft:#fef6ec;
  --warn-line:#f2d8b6;
  --ring:rgba(16,24,40,.06);
  --shadow-card:0 0 0 1px var(--ring),0 1px 2px rgba(16,24,40,.04),0 4px 12px rgba(16,24,40,.03);
  --shadow-pop:0 0 0 1px var(--ring),0 12px 36px rgba(16,24,40,.14);
  --shadow-toast:0 8px 28px rgba(16,24,40,.22);
  --img-outline:oklch(0 0 0 / 0.1);
  --radius-card:16px;
  --radius-sub:14px;
  --radius-box:12px;
  --radius-ctrl:10px;
  --radius-sm:8px;
}
@media (prefers-color-scheme: dark){
  :root{
    --bg:#0f1117;
    --topbar-bg:rgba(21,24,33,.82);
    --card:#171a23;
    --surface:#1e222e;
    --surface-hover:#252a38;
    --text:#eceff5;
    --muted:#9aa3b4;
    --line:#282d3b;
    --line-strong:#384054;
    --accent:#6680ff;
    --accent-d:#7c93ff;
    --accent-soft:rgba(102,128,255,.16);
    --accent-ring:rgba(102,128,255,.28);
    --danger:#f06c6c;
    --danger-soft:rgba(240,108,108,.14);
    --danger-line:rgba(240,108,108,.35);
    --ok:#3ec080;
    --ok-soft:rgba(62,192,128,.14);
    --warn:#e79b47;
    --warn-soft:rgba(231,155,71,.14);
    --warn-line:rgba(231,155,71,.35);
    --ring:rgba(255,255,255,.07);
    --shadow-card:0 0 0 1px var(--ring),0 1px 2px rgba(0,0,0,.28),0 6px 18px rgba(0,0,0,.18);
    --shadow-pop:0 0 0 1px rgba(255,255,255,.1),0 20px 56px rgba(0,0,0,.5);
    --shadow-toast:0 10px 30px rgba(0,0,0,.45);
    --img-outline:oklch(1 0 0 / 0.1);
  }
}
*{box-sizing:border-box;}
html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;}
body{
  margin:0;background:var(--bg);color:var(--text);
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  padding:0 0 64px;min-height:100vh;
}
.hidden{display:none !important;}
.muted{color:var(--muted);}
.err-text{color:var(--danger);font-size:12.5px;}

/* 顶部粘性导航栏 */
.topbar-wrap{
  position:sticky;top:0;z-index:30;
  background:var(--topbar-bg);
  backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
  border-bottom:1px solid var(--line);
}
.topbar{
  max-width:1024px;margin:0 auto;padding:10px 20px;
  display:flex;align-items:center;gap:16px;flex-wrap:wrap;
}
.brand{display:flex;align-items:center;gap:10px;min-width:0;}
.brand-mark{
  width:34px;height:34px;border-radius:10px;flex:none;
  display:inline-flex;align-items:center;justify-content:center;
  background:var(--accent);color:#fff;
  box-shadow:0 2px 8px rgba(68,97,242,.28);
}
.brand h1{font-size:15.5px;margin:0;line-height:1.2;font-weight:700;letter-spacing:-.01em;}
.brand-sub{display:block;font-size:11px;color:var(--muted);line-height:1.25;margin-top:1px;}

/* 分段导航 Tab */
.nav{
  display:inline-flex;align-items:center;gap:3px;padding:3px;
  background:var(--surface);border:1px solid var(--line);border-radius:11px;
  margin:0 auto;
}
.nav button{
  display:inline-flex;align-items:center;gap:6px;
  padding:6px 14px 6px 12px;border:1px solid transparent;border-radius:8px;
  background:transparent;color:var(--muted);font-size:13px;font-weight:500;
  box-shadow:none;white-space:nowrap;
}
.nav button.active{
  background:var(--card);color:var(--text);
  box-shadow:0 0 0 1px var(--ring),0 1px 3px rgba(16,24,40,.08);
}
.nav button svg{flex:none;}

.topbar-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.who{
  font-size:12px;color:var(--muted);padding:4px 9px;border-radius:999px;
  background:var(--surface);border:1px solid var(--line);
  max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}

/* 主体容器与概览统计 */
main{
  max-width:1024px;margin:20px auto 0;padding:0 20px;
  display:flex;flex-direction:column;gap:16px;
}
.tab-panel{display:flex;flex-direction:column;gap:16px;}

.stats-grid{
  display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;
}
.stat-card{
  background:var(--card);border:1px solid transparent;border-radius:var(--radius-sub);
  padding:14px 16px;box-shadow:var(--shadow-card);
  display:flex;flex-direction:column;align-items:flex-start;gap:3px;text-align:left;
  width:100%;
}
.stat-card-btn{cursor:pointer;transition:transform .12s ease,box-shadow .15s ease;}
.stat-card-btn:active{transform:scale(.985);}
.stat-card.has-issue{box-shadow:0 0 0 1px var(--danger-line),0 2px 10px rgba(217,72,72,.08);background:var(--danger-soft);}
.stat-card.has-issue .stat-value{color:var(--danger);}
.stat-label{font-size:12px;color:var(--muted);font-weight:500;}
.stat-value{font-size:22px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums;color:var(--text);}
.stat-sub{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;}

/* 卡片（外层圆角 > 内层圆角 + 内边距） */
.card{
  background:var(--card);border:1px solid transparent;border-radius:var(--radius-card);
  padding:20px;box-shadow:var(--shadow-card);transition:box-shadow .18s ease;
}
.card.editing{
  box-shadow:0 0 0 1.5px var(--accent),0 6px 20px var(--accent-ring);
}
.card h2{
  font-size:15px;font-weight:650;margin:0 0 14px;letter-spacing:-.01em;
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;
}
.card-head{
  display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap;
}
.card-head h2{margin:0;}

/* 徽章与协议颜色 */
.badge{
  display:inline-flex;align-items:center;font-size:11px;line-height:1;
  padding:4px 7px;border-radius:6px;
  background:var(--accent-soft);color:var(--accent);font-weight:600;
  font-variant-numeric:tabular-nums;white-space:nowrap;
}
.badge.err{background:var(--danger-soft);color:var(--danger);}
.badge.warn{background:var(--warn-soft);color:var(--warn);}
.badge.ok{background:var(--ok-soft);color:var(--ok);}
.badge-btn{border:none;cursor:pointer;}
.type-vmess{background:#eaf3ff;color:#2463c4;}
.type-vless{background:#eafaf1;color:#178a53;}
.type-trojan{background:#fdf0e9;color:#c26a21;}
.type-ss{background:#f3ecfb;color:#7c42c4;}
.type-hysteria2{background:#eaf7fd;color:#1e7fae;}
.type-tuic{background:#eaf6ee;color:#237f4f;}
.type-anytls{background:#fdeef4;color:#b53f7b;}
.type-trusttunnel{background:#eef1fd;color:#3d50bd;}
.type-snell{background:#fef5e7;color:#a85d0b;}
@media (prefers-color-scheme: dark){
  .type-vmess{background:rgba(59,130,246,.18);color:#7cb2ff;}
  .type-vless{background:rgba(34,197,94,.18);color:#6ee7a0;}
  .type-trojan{background:rgba(245,158,11,.18);color:#fbbf6a;}
  .type-ss{background:rgba(168,85,247,.18);color:#c79bff;}
  .type-hysteria2{background:rgba(14,165,233,.18);color:#70d3ff;}
  .type-tuic{background:rgba(16,185,129,.18);color:#6ee0b6;}
  .type-anytls{background:rgba(236,72,153,.18);color:#f993c5;}
  .type-trusttunnel{background:rgba(99,102,241,.2);color:#a5b4fc;}
  .type-snell{background:rgba(249,115,22,.18);color:#fdba74;}
}

/* 按钮与表单控件 */
button{
  padding:8px 15px;border:1px solid var(--line-strong);background:var(--card);
  border-radius:var(--radius-ctrl);cursor:pointer;font:inherit;color:var(--text);
  transition:background-color .14s ease,border-color .14s ease,color .14s ease,transform .1s ease;
  -webkit-tap-highlight-color:transparent;
}
button:active:not(:disabled){transform:scale(.98);}
button.sm{padding:5px 10px;font-size:12px;border-radius:var(--radius-sm);font-weight:500;}
button.btn-icon{display:inline-flex;align-items:center;gap:5px;padding-left:8px;}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:550;}
button.danger{color:var(--danger);border-color:var(--danger-line);background:var(--card);}
button:disabled{opacity:.55;cursor:not-allowed;}
button:focus-visible,.input:focus-visible,.textarea:focus-visible,.select:focus-visible,.select-sm:focus-visible,summary:focus-visible{
  outline:none;box-shadow:0 0 0 3px var(--accent-ring);border-color:var(--accent);
}

.tab{
  padding:6px 14px;border:1px solid var(--line);background:var(--surface);border-radius:999px;
  cursor:pointer;color:var(--muted);font-size:12.5px;font-weight:500;
}
.tab.active{background:var(--accent-soft);border-color:var(--accent);color:var(--accent);}
.toggle-type{display:flex;gap:8px;margin:12px 0;}

.input,.textarea,.select{
  width:100%;padding:9px 12px;border:1px solid var(--line-strong);border-radius:var(--radius-ctrl);
  font:inherit;color:var(--text);background:var(--card);outline:none;
  transition:border-color .14s ease,box-shadow .14s ease;
}
.input::placeholder,.textarea::placeholder{color:var(--muted);opacity:.78;}
.input:focus,.textarea:focus,.select:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-ring);}
.textarea{
  min-height:118px;resize:vertical;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;line-height:1.55;
  background:var(--surface);
}
.select-sm{
  padding:5px 8px;font-size:12px;border:1px solid var(--line-strong);border-radius:var(--radius-sm);
  background:var(--card);color:var(--text);outline:none;cursor:pointer;
}
.select-sm:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-ring);}

.row{display:flex;gap:9px;align-items:center;margin-top:12px;flex-wrap:wrap;}
.row .input{flex:1 1 220px;width:auto;}
.picker-bar{display:flex;gap:8px;align-items:center;margin:8px 0 10px;flex-wrap:wrap;}
.picker-bar .input{flex:1 1 200px;width:auto;padding:7px 10px;font-size:13px;}
.picker-hint{font-size:12.5px;margin:12px 0 4px;color:var(--muted);}
.sel-count{
  font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;
  padding:3px 8px;border-radius:999px;background:var(--surface);border:1px solid var(--line);
}

.msg{font-size:13px;color:var(--muted);}
.msg.ok{color:var(--ok);}
.msg.err{color:var(--danger);}
.msg.warn{color:var(--warn);}

.warn-box{
  display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
  background:var(--warn-soft);border:1px solid var(--warn-line);color:var(--warn);
  border-radius:var(--radius-ctrl);padding:9px 12px;font-size:12.5px;margin-top:10px;
}

/* 预览 / 规则容器 */
.preview-box{
  margin-top:12px;border:1px solid var(--line);border-radius:var(--radius-box);
  padding:12px;background:var(--surface);
}
.preview-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12.5px;flex-wrap:wrap;}
.preview-errors{
  margin:4px 0 8px;padding:8px 10px;background:var(--danger-soft);border:1px solid var(--danger-line);
  border-radius:var(--radius-sm);max-height:140px;overflow:auto;overscroll-behavior:contain;
  font-size:12px;color:var(--danger);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
.preview-errors div+div{margin-top:3px;}
.proto-summary{display:flex;gap:5px;flex-wrap:wrap;margin:4px 0 6px;}
.sub-filter{display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap;}
.sub-filter .input{flex:1 1 200px;width:auto;padding:7px 10px;font-size:13px;}
.node-tools{display:flex;gap:8px;align-items:center;margin:8px 0 6px;flex-wrap:wrap;}
.node-tools .input{flex:1 1 180px;width:auto;padding:6px 10px;font-size:12.5px;}

.rules-box{
  margin-top:12px;border:1px solid var(--line);border-radius:var(--radius-box);
  padding:12px;background:var(--surface);display:flex;flex-direction:column;gap:8px;
}
.rules-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.rules-head span{font-size:12.5px;color:var(--muted);font-weight:500;}
.rule-row{
  display:flex;flex-direction:column;gap:8px;background:var(--card);
  border:1px solid var(--line);border-radius:var(--radius-ctrl);padding:10px;
}
.rule-main{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.rule-main .select-sm{min-width:132px;padding:6px 8px;}
.rule-main .input{flex:1 1 140px;width:auto;padding:6px 9px;font-size:12.5px;}
.rule-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.rule-match{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums;}
.proto-chips{display:flex;gap:4px;flex-wrap:wrap;align-items:center;}
.proto-chip{
  padding:3px 8px;font-size:11px;border-radius:6px;border:1px solid var(--line);
  background:var(--surface);color:var(--muted);cursor:pointer;line-height:1.35;font-weight:500;
}
.proto-chip.active{background:var(--accent);border-color:var(--accent);color:#fff;}

.check-inline{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);cursor:pointer;user-select:none;}
.check-inline input{width:15px;height:15px;accent-color:var(--accent);}
.combo-opts-row{padding:9px 12px;border:1px solid var(--line);border-radius:var(--radius-ctrl);background:var(--surface);gap:14px;}
.opt-inline{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);}
.input-sm{
  padding:4px 8px;font-size:12px;border:1px solid var(--line-strong);border-radius:var(--radius-sm);
  background:var(--card);color:var(--text);outline:none;font:inherit;font-size:12px;
}
.input-sm:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-ring);}
.prefix-input{width:88px;padding:3px 7px;font-size:11.5px;}
.link-opts-panel{
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius-sm);
  background:var(--surface);font-size:12px;margin-top:6px;
}

/* 订阅 & 组合列表项 */
.links,.subs{display:flex;flex-direction:column;gap:10px;}
.links-title{font-size:13px;color:var(--ok);font-weight:500;margin-top:12px;}
.link-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.link-label{width:74px;flex:none;color:var(--muted);font-size:12.5px;}
.link-input{
  flex:1 1 auto;min-width:0;padding:8px 10px;border:1px solid var(--line-strong);border-radius:var(--radius-sm);
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--text);background:var(--surface);
}
.copy{flex:none;padding:7px 12px;font-size:12.5px;}

.sub{
  border:1px solid var(--line);border-radius:var(--radius-sub);padding:14px 16px;
  background:var(--card);display:flex;flex-direction:column;gap:8px;
  transition:border-color .14s ease,background-color .14s ease;
}
.sub.sub-err{border-left:3px solid var(--danger);}
.sub.sub-paused{border-style:dashed;opacity:.86;}
.sub-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.sub-head strong{font-size:14px;font-weight:650;letter-spacing:-.01em;}
.sub-head .muted{font-size:12px;flex:1 1 auto;font-variant-numeric:tabular-nums;}
.sub-url{
  font-size:12px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}
.sub-actions{
  display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;
  padding-top:9px;border-top:1px solid var(--line);
}
.sub-btns{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto;}
.sub-meta{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;}

details{
  border-top:1px solid var(--line);padding-top:8px;
}
details summary{
  cursor:pointer;color:var(--muted);font-size:12.5px;font-weight:500;
  outline:none;user-select:none;width:fit-content;border-radius:6px;padding:2px 4px;
}
details[open] summary{margin-bottom:4px;color:var(--text);}

/* 组合选择器 */
.picker{
  border:1px solid var(--line);border-radius:var(--radius-box);background:var(--surface);
  padding:6px;
}
.group{padding:8px 10px;border-radius:var(--radius-sm);background:var(--card);border:1px solid var(--line);}
.group+.group{margin-top:6px;}
.group-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.group-head .gname{font-weight:600;font-size:13.5px;flex:0 1 auto;cursor:pointer;}
.group-head .muted{font-size:12px;font-variant-numeric:tabular-nums;}
.group-actions{margin-left:auto;display:flex;gap:6px;align-items:center;}
.gnodes{display:flex;flex-direction:column;gap:2px;margin:8px 0 0 22px;}
.gnode{
  display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:var(--radius-sm);font-size:13px;
}
.gnode input,.group-head input{width:15px;height:15px;accent-color:var(--accent);flex:none;}
.gnode .node-name{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.gnode .node-addr{
  color:var(--muted);font-size:11.5px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  flex:none;font-variant-numeric:tabular-nums;
}
.gnode-copy{padding:2px 8px;font-size:11px;border-radius:6px;flex:none;}
.more-btn{margin:6px 0 2px;align-self:flex-start;}

.foot{
  max-width:1024px;margin:22px auto 0;padding:0 20px;
  color:var(--muted);font-size:12px;text-align:center;
}
.boot{max-width:360px;margin:120px auto;text-align:center;color:var(--muted);font-size:14px;}

/* 登录 / 初始化 */
.auth{min-height:86vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;}
.auth-card{
  width:100%;max-width:380px;background:var(--card);border:1px solid transparent;
  border-radius:18px;padding:34px 28px 28px;box-shadow:var(--shadow-pop);
}
.auth-logo{margin:0 auto 14px;display:flex;width:44px;height:44px;border-radius:12px;}
.auth-card h1{font-size:20px;margin:0 0 6px;text-align:center;letter-spacing:-.02em;}
.auth-sub{color:var(--muted);font-size:13px;margin:0 0 22px;text-align:center;}
.field{display:block;margin-bottom:14px;}
.field>span{display:block;font-size:12.5px;color:var(--muted);margin-bottom:6px;font-weight:500;}
.auth-btn{width:100%;margin-top:6px;padding:10px 16px;}
.auth-msg{min-height:18px;margin:10px 0 0;font-size:13px;text-align:center;}

/* 弹窗与 Toast */
.modal-mask{
  position:fixed;inset:0;background:rgba(12,15,24,.5);
  backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);
  display:flex;align-items:center;justify-content:center;padding:16px;z-index:60;
  overflow:auto;overscroll-behavior:contain;
}
.modal{
  width:100%;max-width:440px;background:var(--card);border:1px solid transparent;
  border-radius:18px;padding:22px 24px;box-shadow:var(--shadow-pop);
  animation:popIn .16s ease-out;
}
.modal-sm{max-width:380px;}
.modal-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:10px;}
.modal-head h3{margin:0;font-size:16px;font-weight:650;}
.confirm-text{margin:0 0 18px;font-size:14px;color:var(--text);line-height:1.55;}
.confirm-actions{display:flex;justify-content:flex-end;gap:8px;}
.section-sep{border-top:1px solid var(--line);margin:16px 0;padding-top:14px;}
.file-input{font-size:12.5px;width:100%;color:var(--muted);}
.qr-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;}
.qr-img{
  width:220px;height:220px;border-radius:12px;padding:8px;background:#fff;
  outline:1px solid var(--img-outline);outline-offset:-1px;
}
.toast{
  position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:100;
  background:#181c26;color:#fff;padding:10px 18px;border-radius:10px;
  font-size:13px;font-weight:500;box-shadow:var(--shadow-toast);max-width:90vw;text-align:center;
  animation:toastIn .18s ease-out;
}
.toast.ok{background:var(--ok);}
.toast.err{background:var(--danger);}
.adv-details{margin-top:8px;border:1px solid var(--line);border-radius:10px;padding:8px 12px;background:var(--surface);}
.adv-details>summary{cursor:pointer;font-size:13px;font-weight:500;color:var(--muted);}
.adv-body{display:flex;flex-direction:column;gap:10px;margin-top:10px;}
.adv-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.rename-list{display:flex;flex-direction:column;gap:6px;}
.rename-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.rename-row .input-sm{flex:1 1 120px;min-width:100px;}
.textarea-sm{min-height:84px;font-size:12px;}
.modal-lg{max-width:680px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;}
.modal-xl{max-width:840px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;}
.modal-body{flex:1 1 auto;overflow:auto;min-height:0;overscroll-behavior:contain;padding:2px 8px 4px 2px;}
.modal-foot{border-top:1px solid var(--line);padding-top:12px;margin-top:12px;flex:none;}
#confirmModal{z-index:70;}
body.modal-open{overflow:hidden;}
.head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
#comboNewLinks{margin-bottom:14px;}
#comboNewLinks:empty{display:none;margin-bottom:0;}
.logs-list{max-height:360px;overflow:auto;display:flex;flex-direction:column;gap:6px;overscroll-behavior:contain;}
.log-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--line);border-radius:8px;font-size:12px;background:var(--surface);}
.log-ua{color:var(--muted);flex:1 1 180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.sub-userinfo{font-size:12px;color:var(--accent);font-variant-numeric:tabular-nums;}

@keyframes popIn{
  from{opacity:0;transform:scale(.965) translateY(4px);}
  to{opacity:1;transform:scale(1) translateY(0);}
}
@keyframes toastIn{
  from{opacity:0;transform:translate(-50%,10px);}
  to{opacity:1;transform:translate(-50%,0);}
}

/* 仅在支持悬停的指针设备上启用 hover，防止触屏粘滞 */
@media (hover: hover){
  button:hover:not(:disabled){border-color:var(--muted);background:var(--surface-hover);}
  button.primary:hover:not(:disabled){background:var(--accent-d);border-color:var(--accent-d);}
  button.danger:hover:not(:disabled){background:var(--danger-soft);border-color:var(--danger);}
  .nav button:hover:not(.active){color:var(--text);background:var(--surface-hover);border-color:transparent;}
  .nav button.active:hover{background:var(--card);border-color:transparent;}
  .tab:hover:not(.active){border-color:var(--line-strong);color:var(--text);}
  .stat-card-btn:hover{box-shadow:0 0 0 1px var(--line-strong),0 4px 14px rgba(16,24,40,.08);}
  .sub:hover{border-color:var(--line-strong);}
  .gnode:hover{background:var(--surface-hover);}
  .proto-chip:hover:not(.active){border-color:var(--line-strong);color:var(--text);background:var(--card);}
  details summary:hover{color:var(--text);}
}

@media (prefers-reduced-motion: reduce){
  *,*::before,*::after{animation-duration:.01ms !important;transition-duration:.01ms !important;}
}

/* 响应式适配 */
@media (max-width: 720px){
  .topbar{padding:10px 14px;gap:10px;}
  .nav{order:3;width:100%;margin:0;}
  .nav button{flex:1 1 50%;justify-content:center;}
  .topbar-actions{margin-left:auto;}
  .who{display:none;}
  main{padding:0 14px;margin-top:14px;}
  .stats-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;}
  .card{padding:16px;}
  .modal-mask{padding:10px;}
  .modal,.modal-lg,.modal-xl{padding:16px;max-height:calc(100vh - 20px);}
  .gnodes{margin-left:8px;}
  .sub-actions{flex-direction:column;align-items:stretch;}
  .sub-btns{margin-left:0;}
  .sub-btns button{flex:1 1 auto;}
}
@media (max-width: 520px){
  .gnode .node-addr{display:none;}
  .rule-match{margin-left:0;width:100%;}
  .link-row{width:100%;}
  .link-row .select-sm{flex:1 1 auto;}
}
`;
