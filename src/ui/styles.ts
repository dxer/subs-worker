export const UI_CSS = `:root{
  --bg:#f5f6f8; --card:#ffffff; --text:#1f2430; --muted:#8a91a0;
  --line:#e6e8ee; --accent:#4f6ef7; --accent-d:#3d5ae0; --danger:#e05a5a;
  --ok:#2ea36b; --warn:#d07a2f; --radius:14px;
}
*{box-sizing:border-box;}
body{
  margin:0;background:var(--bg);color:var(--text);
  font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  padding:24px 16px 64px;
}
header{
  max-width:960px;margin:0 auto 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
}
header h1{font-size:20px;margin:0;flex:1 1 auto;}
header h1 span{color:var(--muted);font-size:13px;font-weight:400;margin-left:8px;}
.who{color:var(--muted);font-size:12.5px;margin-right:4px;}
.nav{max-width:960px;margin:0 auto 16px;display:flex;gap:8px;flex-wrap:wrap;}
.nav button{background:#fff;color:var(--muted);border:1px solid var(--line);}
.nav button.active{background:var(--accent);border-color:var(--accent);color:#fff;}
main{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:16px;}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:18px 20px;}
.card h2{font-size:15px;margin:0 0 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap;}
.card-head h2{margin:0;}
.badge{
  display:inline-block;font-size:11px;line-height:1;padding:4px 7px;border-radius:6px;
  background:#eef1fb;color:var(--accent);font-weight:600;
}
.badge.err{background:#fdeeee;color:var(--danger);}
.badge.warn{background:#fdf4ea;color:var(--warn);}
.type-vmess{background:#eaf3ff;color:#2f6fd0;}
.type-vless{background:#eafaf1;color:#1f9d61;}
.type-trojan{background:#fdf0e9;color:#d07a2f;}
.type-ss{background:#f3ecfb;color:#8a4fd0;}
.type-hysteria2{background:#eaf7fd;color:#2f8fbf;}
.type-tuic{background:#eaf6ee;color:#2f8f5b;}
.type-anytls{background:#fdeef4;color:#c04f88;}
.tab{
  padding:7px 14px;border:1px solid var(--line);background:#fff;border-radius:20px;
  cursor:pointer;color:var(--muted);font-size:13px;
}
.tab.active{background:var(--accent);border-color:var(--accent);color:#fff;}
.toggle-type{display:flex;gap:8px;margin:12px 0;}
.input,.textarea,.select{
  width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;
  font:inherit;color:inherit;background:#fff;outline:none;
}
.input:focus,.textarea:focus,.select:focus{border-color:var(--accent);}
.textarea{min-height:110px;resize:vertical;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;}
.hidden{display:none !important;}
.row{display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap;}
.row .input{flex:1 1 240px;width:auto;}
.picker-bar{display:flex;gap:8px;align-items:center;margin:10px 0 8px;flex-wrap:wrap;}
.picker-bar .input{flex:1 1 200px;width:auto;padding:8px 10px;}
.picker-hint{font-size:12.5px;margin:12px 0 6px;color:var(--muted);}
.sel-count{font-size:12.5px;color:var(--muted);}
button{
  padding:9px 16px;border:1px solid var(--line);background:#fff;border-radius:10px;
  cursor:pointer;font:inherit;color:var(--text);transition:.15s;
}
button.sm{padding:5px 10px;font-size:12px;border-radius:8px;}
.select-sm{padding:4px 8px;font-size:12px;border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--text);outline:none;cursor:pointer;}
.select-sm:focus{border-color:var(--accent);}
button:hover{border-color:#c9cdd8;}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff;}
button.primary:hover{background:var(--accent-d);border-color:var(--accent-d);}
button.danger{color:var(--danger);border-color:#f0d0d0;background:#fff;}
button.danger:hover{background:#fdf2f2;}
button:disabled{opacity:.6;cursor:default;}
.msg{font-size:13px;color:var(--muted);}
.msg.ok{color:var(--ok);}
.msg.err{color:var(--danger);}
.msg.warn{color:var(--warn);}
.muted{color:var(--muted);}
.err-text{color:var(--danger);font-size:12.5px;}
.warn-box{
  display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
  background:#fdf6ec;border:1px solid #f2dbb8;color:#995c1a;border-radius:10px;
  padding:8px 12px;font-size:12.5px;margin-top:10px;
}
.preview-box{
  margin-top:12px;border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:#fafbfd;
}
.preview-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;font-size:12.5px;}
.rules-box{margin-top:12px;border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:#fafbfd;display:flex;flex-direction:column;gap:8px;}
.rules-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.rules-head span{font-size:12.5px;color:var(--muted);}
.rule-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#fff;border:1px solid var(--line);border-radius:9px;padding:8px;}
.rule-row .select-sm{min-width:130px;}
.rule-row .input{flex:1 1 130px;width:auto;padding:6px 8px;font-size:12.5px;}
.check-inline{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);cursor:pointer;user-select:none;}
.check-inline input{width:15px;height:15px;accent-color:var(--accent);}
.links,.subs{display:flex;flex-direction:column;gap:10px;}
.links-title{font-size:13px;color:var(--ok);margin-top:14px;}
.link-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.link-label{width:74px;flex:none;color:var(--muted);font-size:12.5px;}
.link-input{
  flex:1 1 auto;min-width:0;padding:8px 10px;border:1px solid var(--line);border-radius:9px;
  font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:#4a5162;background:#fafbfd;
}
.copy{flex:none;padding:7px 12px;font-size:12.5px;}
.sub{border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;}
.sub-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.sub-head strong{font-size:14px;}
.sub-head .muted{font-size:12.5px;flex:1 1 auto;}
details summary{cursor:pointer;color:var(--muted);font-size:12.5px;outline:none;}
.picker{border:1px solid var(--line);border-radius:12px;max-height:420px;overflow:auto;padding:6px;}
.group{padding:8px 10px;border-radius:9px;}
.group+.group{border-top:1px solid var(--line);}
.group-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.group-head .gname{font-weight:600;font-size:13.5px;flex:0 1 auto;cursor:pointer;}
.group-head .muted{font-size:12px;}
.group-actions{margin-left:auto;display:flex;gap:6px;align-items:center;}
.gnodes{display:flex;flex-direction:column;gap:1px;margin:6px 0 0 22px;}
.gnode{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:7px;font-size:13px;}
.gnode:hover{background:#f7f8fb;}
.gnode input,.group-head input{width:15px;height:15px;accent-color:var(--accent);flex:none;}
.gnode .node-name{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.gnode .node-addr{color:var(--muted);font-size:12px;font-family:ui-monospace,Menlo,Consolas,monospace;flex:none;}
.more-btn{margin:6px 0 2px;align-self:flex-start;}
.foot{max-width:960px;margin:22px auto 0;color:var(--muted);font-size:12.5px;text-align:center;}
.boot{max-width:360px;margin:100px auto;text-align:center;color:var(--muted);}
.auth{min-height:72vh;display:flex;align-items:center;justify-content:center;}
.auth-card{
  width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);
  border-radius:16px;padding:32px 28px;box-shadow:0 12px 36px rgba(30,40,70,.08);
}
.auth-card h1{font-size:20px;margin:0 0 6px;text-align:center;}
.auth-sub{color:var(--muted);font-size:13px;margin:0 0 22px;text-align:center;}
.field{display:block;margin-bottom:14px;}
.field>span{display:block;font-size:12.5px;color:var(--muted);margin-bottom:6px;}
.auth-btn{width:100%;margin-top:4px;}
.auth-msg{min-height:18px;margin:10px 0 0;font-size:13px;}
.modal-mask{
  position:fixed;inset:0;background:rgba(18,22,33,.45);
  display:flex;align-items:center;justify-content:center;padding:16px;z-index:50;
}
.modal{
  width:100%;max-width:440px;background:var(--card);border:1px solid var(--line);
  border-radius:16px;padding:22px 24px;box-shadow:0 16px 48px rgba(15,20,40,.18);
}
.modal-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;}
.modal-head h3{margin:0;font-size:16px;}
.section-sep{border-top:1px solid var(--line);margin:16px 0;padding-top:14px;}
.file-input{font-size:12.5px;width:100%;}
.qr-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;}
.qr-img{width:220px;height:220px;border:1px solid var(--line);border-radius:12px;padding:8px;background:#fff;}
.toast{
  position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:100;
  background:#1f2430;color:#fff;padding:10px 18px;border-radius:10px;
  font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.22);max-width:90vw;text-align:center;
}
.toast.ok{background:var(--ok);}
.toast.err{background:var(--danger);}
`;
