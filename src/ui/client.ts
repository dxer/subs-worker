export const UI_CLIENT_JS = `(function(){
  var SRC_TYPE = 'local';
  var SOURCES = [];
  var SOURCE_NODES = {};
  var SOURCE_LOADING = {};
  var COMBOS = [];
  var SEL = {};
  var RULES = [];
  var RENAME_RULES = [];
  var PREFIXES = {};
  var EXPANDED_GROUPS = {};
  var GROUP_LIMITS = {};
  var PICKER_QUERY = '';
  var EDITING_ID = null;
  var EDITING_SOURCE_ID = null;
  var DIRTY_SOURCE = false;
  var DIRTY_COMBO = false;
  var CURRENT_TAB = 'subs';
  var CURRENT_USER = '';
  var PAGE_SIZE = 100;
  var TOAST_TIMER = null;
  var PICKER_SEARCH_TIMER = null;
  var SRC_QUERY = '';
  var SRC_FILTER_TYPE = 'all';
  var NEW_LINK_COMBO_ID = null;
  var CONFIRM_RESOLVE = null;
  var ALL_PROTOCOLS = ['vmess', 'vless', 'trojan', 'ss', 'hysteria2', 'tuic', 'anytls', 'trusttunnel', 'snell'];
  var FORMAT_KEY = 'subs_link_format';
  var OPTS_KEY = 'subs_link_opts';
  var LINK_TYPES = [
    { key: 'base64', label: 'Base64' },
    { key: 'clash', label: 'Clash' },
    { key: 'clashProvider', label: 'Clash Provider' },
    { key: 'singbox', label: 'sing-box' },
    { key: 'singboxNoTun', label: 'sing-box (无 TUN)' },
    { key: 'singboxOutbounds', label: 'sing-box (仅 outbounds)' }
  ];
  var PREF_FORMAT = 'base64';
  var LINK_OPTS = { rules: 'full', mirror: 'jsdelivr', groups: 'default', adblock: false };
  try {
    var savedFmt = localStorage.getItem(FORMAT_KEY);
    if(savedFmt && LINK_TYPES.some(function(t){ return t.key === savedFmt; })) PREF_FORMAT = savedFmt;
    var savedOpts = localStorage.getItem(OPTS_KEY);
    if(savedOpts){
      var po = JSON.parse(savedOpts);
      if(po && typeof po === 'object'){
        if(po.rules === 'lite' || po.rules === 'full') LINK_OPTS.rules = po.rules;
        if(po.mirror === 'jsdelivr' || po.mirror === 'ghfast' || po.mirror === 'self') LINK_OPTS.mirror = po.mirror;
        if(po.groups === 'default' || po.groups === 'region') LINK_OPTS.groups = po.groups;
        LINK_OPTS.adblock = Boolean(po.adblock);
      }
    }
  } catch(e) {}

  function setPrefFormat(fmt){
    PREF_FORMAT = fmt;
    try { localStorage.setItem(FORMAT_KEY, fmt); } catch(e) {}
  }
  function saveLinkOpts(){
    try { localStorage.setItem(OPTS_KEY, JSON.stringify(LINK_OPTS)); } catch(e) {}
  }
  function applyLinkOpts(baseUrl, fmt){
    if(!baseUrl || fmt === 'base64' || fmt === 'clashProvider') return baseUrl;
    var params = [];
    if(LINK_OPTS.rules === 'lite') params.push('rules=lite');
    if(LINK_OPTS.rules === 'full' && LINK_OPTS.mirror && LINK_OPTS.mirror !== 'jsdelivr'){
      params.push('mirror=' + LINK_OPTS.mirror);
    }
    if(fmt === 'clash' && LINK_OPTS.groups === 'region') params.push('groups=region');
    if(LINK_OPTS.rules === 'full' && LINK_OPTS.adblock) params.push('adblock=1');
    if(!params.length) return baseUrl;
    return baseUrl + (baseUrl.indexOf('?') >= 0 ? '&' : '?') + params.join('&');
  }

  function $(id){ return document.getElementById(id); }
  function el(tag, cls, text){
    var e = document.createElement(tag);
    if(cls) e.className = cls;
    if(text != null) e.textContent = text;
    return e;
  }

  function showToast(msg, type){
    var box = $('toast');
    if(!box) return;
    box.textContent = msg;
    box.className = 'toast' + (type ? (' ' + type) : '');
    if(TOAST_TIMER) clearTimeout(TOAST_TIMER);
    TOAST_TIMER = setTimeout(function(){ box.classList.add('hidden'); }, 2600);
  }

  function showConfirm(message, opts){
    opts = opts || {};
    var modal = $('confirmModal');
    if(!modal) return Promise.resolve(confirm(message));
    $('confirmTitle').textContent = opts.title || '请确认';
    $('confirmText').textContent = message;
    var okBtn = $('confirmOkBtn');
    okBtn.textContent = opts.okText || '确定';
    okBtn.className = opts.danger ? 'danger' : 'primary';
    modal.classList.remove('hidden');
    syncBodyScrollLock();
    if(CONFIRM_RESOLVE){ CONFIRM_RESOLVE(false); CONFIRM_RESOLVE = null; }
    return new Promise(function(resolve){
      CONFIRM_RESOLVE = resolve;
    });
  }
  function closeConfirm(result){
    var modal = $('confirmModal');
    if(modal) modal.classList.add('hidden');
    syncBodyScrollLock();
    if(CONFIRM_RESOLVE){
      var fn = CONFIRM_RESOLVE;
      CONFIRM_RESOLVE = null;
      fn(Boolean(result));
    }
  }
  $('confirmCancelBtn').addEventListener('click', function(){ closeConfirm(false); });
  $('confirmOkBtn').addEventListener('click', function(){ closeConfirm(true); });

  function syncBodyScrollLock(){
    var ids = ['srcModal', 'comboModal', 'passModal', 'backupModal', 'qrModal', 'logsModal', 'confirmModal'];
    var anyOpen = ids.some(function(id){
      var m = $(id);
      return m && !m.classList.contains('hidden');
    });
    document.body.classList.toggle('modal-open', anyOpen);
  }
  function openModalEl(id){
    var m = $(id);
    if(!m) return;
    m.classList.remove('hidden');
    syncBodyScrollLock();
  }
  function hideModalEl(id){
    var m = $(id);
    if(!m) return;
    m.classList.add('hidden');
    syncBodyScrollLock();
  }
  function openSrcModal(){
    openModalEl('srcModal');
    setTimeout(function(){ if($('srcName') && $('srcName').focus) $('srcName').focus(); }, 30);
  }
  function closeSrcModal(force){
    if(!force && DIRTY_SOURCE){
      showConfirm('有未保存的订阅修改，确定关闭并放弃修改？', { danger: true, okText: '放弃并关闭' })
        .then(function(ok){ if(ok){ resetSourceEdit(); hideModalEl('srcModal'); } });
      return;
    }
    resetSourceEdit();
    hideModalEl('srcModal');
  }
  function openComboModal(){
    openModalEl('comboModal');
    prefetchNeededForPicker();
    renderPicker();
    renderRules();
    renderRenameRules();
    setTimeout(function(){ if($('comboName') && $('comboName').focus) $('comboName').focus(); }, 30);
  }
  function closeComboModal(force){
    if(!force && DIRTY_COMBO){
      showConfirm('有未保存的组合订阅修改，确定关闭并放弃修改？', { danger: true, okText: '放弃并关闭' })
        .then(function(ok){ if(ok){ resetComboEdit(); hideModalEl('comboModal'); } });
      return;
    }
    resetComboEdit();
    hideModalEl('comboModal');
  }

  ['srcModal', 'comboModal', 'passModal', 'backupModal', 'qrModal', 'logsModal', 'confirmModal'].forEach(function(id){
    var mask = $(id);
    if(!mask) return;
    mask.addEventListener('click', function(e){
      if(e.target !== mask) return;
      if(id === 'confirmModal'){ closeConfirm(false); syncBodyScrollLock(); }
      else if(id === 'srcModal') closeSrcModal(false);
      else if(id === 'comboModal') closeComboModal(false);
      else hideModalEl(id);
    });
  });
  document.addEventListener('keydown', function(e){
    if(e.key !== 'Escape') return;
    if(!$('confirmModal').classList.contains('hidden')){ closeConfirm(false); syncBodyScrollLock(); return; }
    if(!$('logsModal').classList.contains('hidden')){ hideModalEl('logsModal'); return; }
    if(!$('qrModal').classList.contains('hidden')){ hideModalEl('qrModal'); return; }
    if(!$('backupModal').classList.contains('hidden')){ hideModalEl('backupModal'); return; }
    if(!$('passModal').classList.contains('hidden')){ hideModalEl('passModal'); return; }
    if(!$('comboModal').classList.contains('hidden')){ closeComboModal(false); return; }
    if(!$('srcModal').classList.contains('hidden')){ closeSrcModal(false); return; }
  });

  function countByProtocol(nodes){
    var map = {};
    (nodes || []).forEach(function(n){
      var t = n.type || 'other';
      map[t] = (map[t] || 0) + 1;
    });
    return map;
  }
  function renderProtoSummary(container, nodes){
    container.innerHTML = '';
    var map = countByProtocol(nodes);
    var keys = Object.keys(map).sort(function(a, b){ return map[b] - map[a]; });
    keys.forEach(function(k){
      container.appendChild(el('span', 'badge type-' + k, k + ' ' + map[k]));
    });
  }

  function api(path, opts){
    opts = opts || {};
    opts.credentials = 'same-origin';
    if(opts.body && !(opts.body instanceof FormData)){
      opts.headers = opts.headers || {};
      opts.headers['content-type'] = 'application/json';
    }
    return fetch(path, opts).then(function(r){
      return r.text().then(function(txt){
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch(e) {}
        if(!r.ok){
          if(r.status === 401 && path.indexOf('/api/login') !== 0 && path.indexOf('/api/setup') !== 0 && path.indexOf('/api/password') !== 0) showLogin();
          throw new Error((data && data.error) || ('HTTP ' + r.status));
        }
        return data;
      });
    });
  }

  function showLogin(){
    $('boot').classList.add('hidden');
    $('app').classList.add('hidden');
    $('setup').classList.add('hidden');
    $('login').classList.remove('hidden');
    $('who').textContent = '';
    if($('password')) $('password').value = '';
    if($('username')) $('username').focus();
  }
  function showSetup(requiresToken){
    $('boot').classList.add('hidden');
    $('app').classList.add('hidden');
    $('login').classList.add('hidden');
    $('setup').classList.remove('hidden');
    $('setupTokenField').classList.toggle('hidden', !requiresToken);
    if($('setUser')) $('setUser').focus();
  }
  function showApp(user){
    CURRENT_USER = user || '';
    $('boot').classList.add('hidden');
    $('login').classList.add('hidden');
    $('setup').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('who').textContent = CURRENT_USER || '';
    $('who').classList.toggle('hidden', !CURRENT_USER);
    setTab('subs', true);
    loadSources();
    loadCombos();
  }

  function renderStats(){
    var totalSources = SOURCES.length;
    var onlineCount = 0;
    var localCount = 0;
    var totalNodes = 0;
    var errSources = 0;
    SOURCES.forEach(function(s){
      if(s.type === 'online') onlineCount++; else localCount++;
      totalNodes += (typeof s.nodeCount === 'number' ? s.nodeCount : 0);
      if(s.lastError) errSources++;
    });
    var totalCombos = COMBOS.length;
    var enabledCombos = 0;
    var missingCombos = 0;
    COMBOS.forEach(function(c){
      if(c.enabled !== false) enabledCombos++;
      if(c.missingCount > 0) missingCombos++;
    });
    var issues = errSources + missingCombos;
    $('statSources').textContent = String(totalSources);
    $('statSourcesSub').textContent = '本地 ' + localCount + ' · 在线 ' + onlineCount;
    $('statNodes').textContent = String(totalNodes);
    $('statCombos').textContent = String(totalCombos);
    $('statCombosSub').textContent = '已启用 ' + enabledCombos;
    $('statIssues').textContent = String(issues);
    if(issues > 0){
      var parts = [];
      if(errSources) parts.push('订阅异常 ' + errSources);
      if(missingCombos) parts.push('组合失效 ' + missingCombos);
      $('statIssuesSub').textContent = parts.join(' · ');
    } else {
      $('statIssuesSub').textContent = '运行正常';
    }
    $('statIssuesCard').classList.toggle('has-issue', issues > 0);
  }

  $('statIssuesCard').addEventListener('click', function(){
    var hasErrSrc = SOURCES.some(function(s){ return Boolean(s.lastError); });
    var hasMissCombo = COMBOS.some(function(c){ return c.missingCount > 0; });
    if(hasErrSrc) setTab('subs');
    else if(hasMissCombo) setTab('combos');
    else showToast('全部订阅与组合运行正常', 'ok');
  });

  $('loginForm').addEventListener('submit', function(e){
    e.preventDefault();
    var msg = $('loginMsg');
    var username = $('username').value.trim();
    var password = $('password').value;
    if(!username || !password){ msg.textContent = '请输入用户名和密码'; return; }
    msg.textContent = '登录中…';
    api('/api/login', { method: 'POST', body: JSON.stringify({ username: username, password: password }) })
      .then(function(d){ msg.textContent = ''; showApp(d && d.user); })
      .catch(function(err){ msg.textContent = err.message; });
  });

  $('setupForm').addEventListener('submit', function(e){
    e.preventDefault();
    var msg = $('setupMsg');
    var username = $('setUser').value.trim();
    var p1 = $('setPass').value;
    var p2 = $('setPass2').value;
    var setupToken = $('setupToken').value;
    if(!username){ msg.textContent = '请输入用户名'; return; }
    if(p1.length < 8){ msg.textContent = '密码至少 8 位'; return; }
    if(p1 !== p2){ msg.textContent = '两次输入的密码不一致'; return; }
    msg.textContent = '保存中…';
    api('/api/setup', { method: 'POST', body: JSON.stringify({ username: username, password: p1, setupToken: setupToken }) })
      .then(function(d){ msg.textContent = ''; showApp(d && d.user); })
      .catch(function(err){
        if(err && err.message.indexOf('已初始化') >= 0){ showLogin(); return; }
        msg.textContent = err.message;
      });
  });

  $('logoutBtn').addEventListener('click', function(){
    api('/api/logout', { method: 'POST' }).then(showLogin, showLogin);
  });

  function setTab(t, force){
    if(!force && t !== CURRENT_TAB){
      if(CURRENT_TAB === 'subs' && EDITING_SOURCE_ID && DIRTY_SOURCE){
        showConfirm('正在编辑订阅且有未保存的修改，确定切换标签并放弃修改？', { danger: true, okText: '放弃并切换' })
          .then(function(ok){ if(ok){ resetSourceEdit(); setTab(t, true); } });
        return;
      }
      if(CURRENT_TAB === 'combos' && EDITING_ID && DIRTY_COMBO){
        showConfirm('正在编辑组合订阅且有未保存的修改，确定切换标签并放弃修改？', { danger: true, okText: '放弃并切换' })
          .then(function(ok){ if(ok){ resetComboEdit(); setTab(t, true); } });
        return;
      }
    }
    CURRENT_TAB = t;
    $('tabSubs').classList.toggle('hidden', t !== 'subs');
    $('tabCombos').classList.toggle('hidden', t !== 'combos');
    $('navSubs').classList.toggle('active', t === 'subs');
    $('navCombos').classList.toggle('active', t === 'combos');
    if(t === 'combos'){
      prefetchNeededForPicker();
      renderPicker();
      renderRules();
    }
  }
  $('navSubs').addEventListener('click', function(){ setTab('subs'); });
  $('navCombos').addEventListener('click', function(){ setTab('combos'); });

  function setSrcType(t){
    SRC_TYPE = t;
    $('typeLocal').classList.toggle('active', t === 'local');
    $('typeOnline').classList.toggle('active', t === 'online');
    $('srcText').classList.toggle('hidden', t !== 'local');
    $('srcUrl').classList.toggle('hidden', t !== 'online');
  }
  $('typeLocal').addEventListener('click', function(){ setSrcType('local'); DIRTY_SOURCE = true; });
  $('typeOnline').addEventListener('click', function(){ setSrcType('online'); DIRTY_SOURCE = true; });
  $('srcName').addEventListener('input', function(){ DIRTY_SOURCE = true; });
  $('srcText').addEventListener('input', function(){ DIRTY_SOURCE = true; });
  $('srcUrl').addEventListener('input', function(){ DIRTY_SOURCE = true; });

  function ensureSourceNodes(id){
    if(SOURCE_NODES[id]) return Promise.resolve(SOURCE_NODES[id]);
    if(SOURCE_LOADING[id]) return SOURCE_LOADING[id];
    SOURCE_LOADING[id] = api('/api/sources/' + id).then(function(d){
      SOURCE_NODES[id] = (d && d.nodes) || [];
      delete SOURCE_LOADING[id];
      return SOURCE_NODES[id];
    }).catch(function(e){
      delete SOURCE_LOADING[id];
      throw e;
    });
    return SOURCE_LOADING[id];
  }

  function createSource(){
    var name = $('srcName').value.trim();
    var msg = $('srcMsg');
    var body;
    if(SRC_TYPE === 'online'){
      var u = $('srcUrl').value.trim();
      if(!u){ msg.textContent = '请输入在线订阅链接'; msg.className = 'msg err'; return; }
      body = { name: name, type: 'online', url: u };
    } else {
      var t = $('srcText').value.trim();
      if(!t){ msg.textContent = '请粘贴节点内容'; msg.className = 'msg err'; return; }
      body = { name: name, type: 'local', text: t };
    }
    var btn = $('srcCreate');
    if(btn.disabled) return;
    var editing = EDITING_SOURCE_ID;
    var path = editing ? ('/api/sources/' + editing) : '/api/sources';
    var method = editing ? 'PUT' : 'POST';
    btn.disabled = true;
    msg.textContent = editing ? '保存中…' : '创建中…'; msg.className = 'msg';
    api(path, { method: method, body: JSON.stringify(body) }).then(function(d){
      msg.textContent = editing ? '已保存' : '创建成功'; msg.className = 'msg ok';
      closeSrcModal(true);
      upsertSource(d);
      loadCombos();
      showToast(editing ? '订阅已保存' : '订阅创建成功', 'ok');
    }).catch(function(e){ msg.textContent = e.message; msg.className = 'msg err'; })
      .finally(function(){ btn.disabled = false; });
  }
  $('srcCreate').addEventListener('click', createSource);
  $('srcCancel').addEventListener('click', function(){ closeSrcModal(false); });
  $('srcModalClose').addEventListener('click', function(){ closeSrcModal(false); });
  $('openNewSrcBtn').addEventListener('click', function(){
    resetSourceEdit();
    $('srcMsg').textContent = ''; $('srcMsg').className = 'msg';
    openSrcModal();
  });

  $('srcPreview').addEventListener('click', function(){
    var msg = $('srcMsg');
    var box = $('srcPreviewBox');
    var body;
    if(SRC_TYPE === 'online'){
      var u = $('srcUrl').value.trim();
      if(!u){ msg.textContent = '请输入在线订阅链接'; msg.className = 'msg err'; return; }
      body = { url: u };
    } else {
      var t = $('srcText').value.trim();
      if(!t){ msg.textContent = '请粘贴节点内容'; msg.className = 'msg err'; return; }
      body = { text: t };
    }
    msg.textContent = '解析中…'; msg.className = 'msg';
    api('/api/parse', { method: 'POST', body: JSON.stringify(body) }).then(function(d){
      var nodes = (d && d.nodes) || [];
      var errors = (d && d.errors) || [];
      msg.textContent = '解析完成：' + nodes.length + ' 个节点';
      msg.className = nodes.length ? 'msg ok' : 'msg err';
      box.innerHTML = '';
      box.classList.remove('hidden');
      var head = el('div', 'preview-head');
      head.appendChild(el('strong', null, '解析预览（' + nodes.length + ' 个节点' + (d.truncated ? '，已截断' : '') + '）'));
      var closeBtn = el('button', 'sm', '收起');
      closeBtn.addEventListener('click', function(){ box.classList.add('hidden'); });
      head.appendChild(closeBtn);
      box.appendChild(head);
      if(errors.length){
        box.appendChild(el('div', 'err-text', '忽略 ' + errors.length + ' 条无效项：'));
        var errBox = el('div', 'preview-errors');
        errors.forEach(function(err){ errBox.appendChild(el('div', null, String(err))); });
        box.appendChild(errBox);
      }
      var protoWrap = el('div', 'proto-summary');
      renderProtoSummary(protoWrap, nodes);
      if(nodes.length) box.appendChild(protoWrap);
      var list = el('div', 'gnodes');
      var limit = Math.min(nodes.length, 30);
      for(var i = 0; i < limit; i++) list.appendChild(readonlyNode(nodes[i]));
      if(nodes.length > limit) list.appendChild(el('div', 'muted', '仅预览前 30 个'));
      box.appendChild(list);
    }).catch(function(e){
      msg.textContent = e.message; msg.className = 'msg err';
      box.classList.add('hidden');
    });
  });

  function startEditSource(s){
    var msg = $('srcMsg');
    var finish = function(nodes){
      EDITING_SOURCE_ID = s.id;
      DIRTY_SOURCE = false;
      $('srcName').value = s.name || '';
      if(s.type === 'online'){
        setSrcType('online');
        $('srcUrl').value = s.url || '';
      } else {
        setSrcType('local');
        $('srcText').value = (nodes || []).map(function(n){ return n.uri; }).join('\\n');
      }
      $('srcFormTitle').textContent = '编辑订阅';
      $('srcCreate').textContent = '保存修改';
      $('srcPreviewBox').classList.add('hidden');
      msg.textContent = ''; msg.className = 'msg';
      openSrcModal();
    };
    if(s.type === 'online' || SOURCE_NODES[s.id]){
      finish(SOURCE_NODES[s.id] || []);
    } else {
      showToast('正在加载节点…');
      ensureSourceNodes(s.id).then(finish).catch(function(e){
        showToast(e.message, 'err');
      });
    }
  }

  function resetSourceEdit(){
    EDITING_SOURCE_ID = null;
    DIRTY_SOURCE = false;
    $('srcName').value = '';
    $('srcText').value = '';
    $('srcUrl').value = '';
    $('srcFormTitle').textContent = '新建订阅';
    $('srcCreate').textContent = '创建订阅';
    $('srcPreviewBox').classList.add('hidden');
    $('srcMsg').textContent = ''; $('srcMsg').className = 'msg';
    setSrcType('local');
  }

  function loadSources(){
    api('/api/sources').then(function(list){
      SOURCES = list || [];
      $('srcCount').textContent = SOURCES.length;
      renderStats();
      renderSources();
      if(CURRENT_TAB === 'combos'){ renderPicker(); renderRules(); }
    }).catch(function(e){
      var box = $('srcList'); box.innerHTML = '';
      box.appendChild(el('p', 'muted', e.message));
    });
  }

  function upsertSource(d){
    if(d && Array.isArray(d.nodes)){
      SOURCE_NODES[d.id] = d.nodes;
    }
      var summary = {
      id: d.id,
      name: d.name,
      type: d.type,
      url: d.url || null,
      nodeCount: typeof d.nodeCount === 'number' ? d.nodeCount : ((d.nodes && d.nodes.length) || 0),
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      lastFetchedAt: d.lastFetchedAt || null,
      lastError: d.lastError || null,
      autoRefresh: d.autoRefresh !== false,
      failCount: typeof d.failCount === 'number' ? d.failCount : 0
    };
    var i = -1;
    for(var k = 0; k < SOURCES.length; k++){ if(SOURCES[k].id === d.id){ i = k; break; } }
    if(i >= 0) SOURCES[i] = summary; else SOURCES.unshift(summary);
    $('srcCount').textContent = SOURCES.length;
    renderStats();
    renderSources();
    if(CURRENT_TAB === 'combos'){ renderPicker(); renderRules(); }
  }

  function readonlyNode(n){
    var row = el('div', 'gnode');
    row.appendChild(el('span', 'badge type-' + n.type, n.type));
    row.appendChild(el('span', 'node-name', n.name || n.server));
    row.appendChild(el('span', 'node-addr', n.server + ':' + n.port));
    if(n.uri){
      var cp = el('button', 'gnode-copy', '复制');
      cp.title = '复制该节点链接';
      cp.addEventListener('click', function(e){
        e.preventDefault();
        e.stopPropagation();
        copyText(n.uri, cp, '节点链接已复制到剪贴板');
      });
      row.appendChild(cp);
    }
    return row;
  }

  function renderNodePage(container, nodes, limit, query){
    container.innerHTML = '';
    var q = (query || '').trim().toLowerCase();
    var filtered = q ? nodes.filter(function(n){ return matchNode(n, q); }) : nodes;
    if(!filtered.length){
      container.appendChild(el('div', 'muted', q ? '无匹配节点' : '暂无节点'));
      return;
    }
    var shown = Math.min(filtered.length, limit);
    for(var i = 0; i < shown; i++) container.appendChild(readonlyNode(filtered[i]));
    if(filtered.length > shown){
      var more = el('button', 'sm more-btn', '显示更多（已显示 ' + shown + ' / ' + filtered.length + '）');
      more.addEventListener('click', function(){ renderNodePage(container, nodes, limit + PAGE_SIZE, query); });
      container.appendChild(more);
    }
  }

  function renderSourceNodesPanel(panel, nodes){
    panel.innerHTML = '';
    var proto = el('div', 'proto-summary');
    renderProtoSummary(proto, nodes);
    panel.appendChild(proto);

    var tools = el('div', 'node-tools');
    var search = document.createElement('input');
    search.className = 'input';
    search.placeholder = '筛选此订阅内节点（名称/地址/协议）…';
    tools.appendChild(search);
    panel.appendChild(tools);

    var list = el('div', 'gnodes');
    panel.appendChild(list);
    renderNodePage(list, nodes, PAGE_SIZE, '');
    search.addEventListener('input', function(){
      renderNodePage(list, nodes, PAGE_SIZE, search.value);
    });
  }

  $('srcSearch').addEventListener('input', function(){
    SRC_QUERY = $('srcSearch').value.trim().toLowerCase();
    renderSources();
  });
  $('srcTypeFilter').addEventListener('change', function(){
    SRC_FILTER_TYPE = $('srcTypeFilter').value || 'all';
    renderSources();
  });

  function renderSources(){
    var box = $('srcList');
    box.innerHTML = '';
    if(!SOURCES.length){ box.appendChild(el('p', 'muted', '暂无订阅，请先创建一个')); return; }
    var visible = SOURCES.filter(function(s){
      if(SRC_FILTER_TYPE !== 'all' && s.type !== SRC_FILTER_TYPE) return false;
      if(!SRC_QUERY) return true;
      var hay = ((s.name || '') + ' ' + (s.url || '')).toLowerCase();
      return hay.indexOf(SRC_QUERY) >= 0;
    });
    if(!visible.length){ box.appendChild(el('p', 'muted', '没有匹配的订阅')); return; }
    visible.forEach(function(s){
      var card = el('div', 'sub' + (s.lastError ? ' sub-err' : ''));
      var head = el('div', 'sub-head');
      head.appendChild(el('strong', null, s.name));
      head.appendChild(el('span', 'badge', s.type === 'online' ? '在线' : '本地'));
      if(s.lastError) head.appendChild(el('span', 'badge err', '刷新异常'));
      if(s.type === 'online' && s.failCount > 0) head.appendChild(el('span', 'badge warn', '连续失败 ' + s.failCount));
      if(s.type === 'online' && s.autoRefresh === false) head.appendChild(el('span', 'badge', '已停自动刷新'));
      var meta = s.nodeCount + ' 个节点 · 更新 ' + new Date(s.updatedAt).toLocaleString('zh-CN');
      if(s.type === 'online' && s.lastFetchedAt){
        meta += ' · 拉取 ' + new Date(s.lastFetchedAt).toLocaleString('zh-CN');
      }
      head.appendChild(el('span', 'muted', meta));
      if(s.type === 'online'){
        var arBtn = el('button', 'sm', s.autoRefresh === false ? '开启自动' : '暂停自动');
        arBtn.title = '控制定时任务是否自动刷新此在线订阅';
        arBtn.addEventListener('click', function(){
          var next = s.autoRefresh === false;
          arBtn.disabled = true;
          api('/api/sources/' + s.id + '/auto-refresh', {
            method: 'POST',
            body: JSON.stringify({ autoRefresh: next })
          }).then(function(d){
            upsertSource(d);
            showToast(next ? '已开启定时自动刷新' : '已暂停定时自动刷新', 'ok');
          }).catch(function(e){ showToast(e.message, 'err'); })
            .finally(function(){ arBtn.disabled = false; });
        });
        head.appendChild(arBtn);
        var rb = el('button', 'sm', '刷新');
        rb.addEventListener('click', function(){ refreshSource(s.id, rb); });
        head.appendChild(rb);
      }
      var edit = el('button', 'sm', '编辑');
      edit.addEventListener('click', function(){ startEditSource(s); });
      head.appendChild(edit);
      var del = el('button', 'sm danger', '删除');
      del.addEventListener('click', function(){
        showConfirm('删除订阅「' + s.name + '」？关联的组合订阅将失去这些节点', { danger: true, okText: '删除' })
          .then(function(ok){ if(ok) removeSource(s.id); });
      });
      head.appendChild(del);
      card.appendChild(head);
      if(s.type === 'online' && s.url){
        var urlEl = el('div', 'sub-url', s.url);
        urlEl.title = s.url;
        card.appendChild(urlEl);
      }
      if(s.userinfo){
        var uiText = formatUserinfo(s.userinfo);
        if(uiText) card.appendChild(el('div', 'sub-userinfo', uiText));
      }
      if(s.lastError){ card.appendChild(el('div', 'err-text', '上次刷新失败：' + s.lastError)); }

      var d = document.createElement('details');
      var sum = document.createElement('summary');
      sum.textContent = '查看节点 (' + s.nodeCount + ')';
      d.appendChild(sum);
      var panel = el('div');
      d.appendChild(panel);
      d.addEventListener('toggle', function(){
        if(!d.open) return;
        if(SOURCE_NODES[s.id]){
          renderSourceNodesPanel(panel, SOURCE_NODES[s.id]);
        } else {
          panel.innerHTML = '';
          panel.appendChild(el('div', 'muted', '加载中…'));
          ensureSourceNodes(s.id).then(function(nodes){
            renderSourceNodesPanel(panel, nodes);
          }).catch(function(e){
            panel.innerHTML = '';
            panel.appendChild(el('div', 'err-text', e.message));
          });
        }
      });
      card.appendChild(d);
      box.appendChild(card);
    });
  }

  function refreshSource(id, btn){
    if(btn){ btn.disabled = true; btn.textContent = '刷新中'; }
    api('/api/sources/' + id + '/refresh', { method: 'POST' })
      .then(function(d){ upsertSource(d); loadCombos(); showToast('刷新成功', 'ok'); })
      .catch(function(e){ showToast(e.message, 'err'); loadSources(); })
      .finally(function(){ if(btn){ btn.disabled = false; btn.textContent = '刷新'; } });
  }

  $('refreshAllBtn').addEventListener('click', function(){
    var btn = $('refreshAllBtn');
    btn.disabled = true; btn.textContent = '刷新中…';
    api('/api/sources/refresh-all', { method: 'POST' })
      .then(function(d){
        SOURCE_NODES = {};
        loadSources();
        loadCombos();
        showToast('刷新完成：成功 ' + d.refreshed + ' 个，失败 ' + d.failed + ' 个', d.failed ? 'err' : 'ok');
      })
      .catch(function(e){ showToast(e.message, 'err'); })
      .finally(function(){ btn.disabled = false; btn.textContent = '全部刷新在线订阅'; });
  });

  function removeSource(id){
    api('/api/sources/' + id, { method: 'DELETE' })
      .then(function(){
        if(EDITING_SOURCE_ID === id) resetSourceEdit();
        SOURCES = SOURCES.filter(function(s){ return s.id !== id; });
        delete SOURCE_NODES[id];
        delete SEL[id];
        $('srcCount').textContent = SOURCES.length;
        renderStats();
        renderSources();
        if(CURRENT_TAB === 'combos'){ renderPicker(); renderRules(); }
        loadCombos();
        showToast('已删除订阅', 'ok');
      })
      .catch(function(e){ showToast(e.message, 'err'); });
  }

  /* ----------------------------- 动态筛选规则 ----------------------------- */

  function splitKw(pattern){
    if(!pattern) return [];
    return String(pattern).split('|').map(function(s){ return s.trim().toLowerCase(); }).filter(Boolean);
  }
  function matchRuleNodesLocal(nodes, rule){
    var inc = splitKw(rule.include);
    var exc = splitKw(rule.exclude);
    var types = (rule.types && rule.types.length) ? rule.types : null;
    return (nodes || []).filter(function(n){
      if(types && types.indexOf(n.type) < 0) return false;
      var hay = ((n.name || '') + ' ' + (n.server || '')).toLowerCase();
      if(inc.length && !inc.some(function(kw){ return hay.indexOf(kw) >= 0; })) return false;
      if(exc.length && exc.some(function(kw){ return hay.indexOf(kw) >= 0; })) return false;
      return true;
    });
  }
  function countRuleMatchesLocal(rule){
    var targets = rule.sourceId === '*' ? SOURCES : SOURCES.filter(function(s){ return s.id === rule.sourceId; });
    if(!targets.length) return { count: 0, unloaded: 0 };
    var count = 0;
    var unloaded = 0;
    targets.forEach(function(s){
      var nodes = SOURCE_NODES[s.id];
      if(!nodes){ unloaded++; return; }
      count += matchRuleNodesLocal(nodes, rule).length;
    });
    return { count: count, unloaded: unloaded };
  }
  function ruleMatchText(rule){
    var r = countRuleMatchesLocal(rule);
    if(r.unloaded > 0) return '已加载源命中 ' + r.count + ' 个（' + r.unloaded + ' 个源待加载）';
    return '命中 ' + r.count + ' 个节点';
  }

  $('addRuleBtn').addEventListener('click', function(){
    RULES.push({ sourceId: '*', include: '', exclude: '', types: [] });
    DIRTY_COMBO = true;
    renderRules();
  });

  function renderRules(){
    var box = $('comboRulesBox');
    box.innerHTML = '';
    if(!RULES.length){
      box.appendChild(el('div', 'muted', '未添加规则（仅使用上方手动勾选，或点击右上角添加规则）'));
      return;
    }
    RULES.forEach(function(rule, idx){
      var row = el('div', 'rule-row');
      var main = el('div', 'rule-main');
      var matchBadge = el('span', 'rule-match', ruleMatchText(rule));
      var updateMatch = function(){ matchBadge.textContent = ruleMatchText(rule); };

      var srcSel = document.createElement('select');
      srcSel.className = 'select-sm';
      var allOpt = document.createElement('option');
      allOpt.value = '*';
      allOpt.textContent = '全部订阅源';
      srcSel.appendChild(allOpt);
      SOURCES.forEach(function(s){
        var o = document.createElement('option');
        o.value = s.id;
        o.textContent = s.name;
        srcSel.appendChild(o);
      });
      srcSel.value = rule.sourceId || '*';
      srcSel.addEventListener('change', function(){
        rule.sourceId = srcSel.value;
        DIRTY_COMBO = true;
        if(rule.sourceId !== '*' && !SOURCE_NODES[rule.sourceId]){
          ensureSourceNodes(rule.sourceId).then(updateMatch).catch(function(){});
        }
        updateMatch();
      });
      main.appendChild(srcSel);

      var inc = document.createElement('input');
      inc.className = 'input';
      inc.placeholder = '包含关键词（如 HK|香港）';
      inc.value = rule.include || '';
      inc.addEventListener('input', function(){ rule.include = inc.value; DIRTY_COMBO = true; updateMatch(); });
      main.appendChild(inc);

      var exc = document.createElement('input');
      exc.className = 'input';
      exc.placeholder = '排除关键词（如 倍率|官网）';
      exc.value = rule.exclude || '';
      exc.addEventListener('input', function(){ rule.exclude = exc.value; DIRTY_COMBO = true; updateMatch(); });
      main.appendChild(exc);

      var del = el('button', 'sm danger', '移除');
      del.addEventListener('click', function(){
        RULES.splice(idx, 1);
        DIRTY_COMBO = true;
        renderRules();
      });
      main.appendChild(del);
      row.appendChild(main);

      var meta = el('div', 'rule-meta');
      var chips = el('div', 'proto-chips');
      chips.appendChild(el('span', 'muted', '协议：'));
      ALL_PROTOCOLS.forEach(function(pt){
        var active = Array.isArray(rule.types) && rule.types.indexOf(pt) >= 0;
        var chip = el('button', 'proto-chip' + (active ? ' active' : ''), pt === 'hysteria2' ? 'hy2' : pt);
        chip.type = 'button';
        chip.addEventListener('click', function(){
          if(!Array.isArray(rule.types)) rule.types = [];
          var i = rule.types.indexOf(pt);
          if(i >= 0) rule.types.splice(i, 1);
          else rule.types.push(pt);
          chip.classList.toggle('active', i < 0);
          DIRTY_COMBO = true;
          updateMatch();
        });
        chips.appendChild(chip);
      });
      meta.appendChild(chips);
      meta.appendChild(matchBadge);
      row.appendChild(meta);
      box.appendChild(row);
    });
  }

  /* ----------------------------- 组合选择器 ----------------------------- */

  function prefetchNeededForPicker(){
    var toLoad = [];
    if(SOURCES.length <= 8){
      SOURCES.forEach(function(s){ if(!SOURCE_NODES[s.id]) toLoad.push(s.id); });
    } else {
      Object.keys(SEL).forEach(function(sid){ if(!SOURCE_NODES[sid]) toLoad.push(sid); });
    }
    if(toLoad.length){
      Promise.all(toLoad.map(function(id){ return ensureSourceNodes(id).catch(function(){ return []; }); }))
        .then(function(){ if(CURRENT_TAB === 'combos'){ renderPicker(); renderRules(); } });
    }
  }

  function matchNode(n, q){
    if(!q) return true;
    var text = ((n.name || '') + ' ' + (n.server || '') + ' ' + (n.type || '')).toLowerCase();
    return text.indexOf(q) >= 0;
  }

  function missingSelectionCount(){
    var missing = 0;
    Object.keys(SEL).forEach(function(sid){
      var nodes = SOURCE_NODES[sid];
      if(!nodes) return;
      var set = {};
      nodes.forEach(function(n){ set[n.uri] = true; });
      Object.keys(SEL[sid]).forEach(function(uri){ if(!set[uri]) missing++; });
    });
    return missing;
  }

  function updateMissingBanner(){
    var cnt = missingSelectionCount();
    var box = $('comboMissingWarn');
    if(cnt > 0){
      $('comboMissingText').textContent = '有 ' + cnt + ' 个已选节点在订阅源中已失效（可能已被删除或链接变更）';
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
    }
  }

  $('comboCleanMissing').addEventListener('click', function(){
    var skippedUnloaded = 0;
    Object.keys(SEL).forEach(function(sid){
      var exists = SOURCES.some(function(s){ return s.id === sid; });
      if(!exists){ delete SEL[sid]; return; }
      var nodes = SOURCE_NODES[sid];
      if(!nodes){ skippedUnloaded++; return; }
      var set = {};
      nodes.forEach(function(n){ set[n.uri] = true; });
      Object.keys(SEL[sid]).forEach(function(uri){ if(!set[uri]) delete SEL[sid][uri]; });
      if(Object.keys(SEL[sid]).length === 0) delete SEL[sid];
    });
    DIRTY_COMBO = true;
    renderPicker();
    if(skippedUnloaded > 0){
      showToast('已清理已加载源的失效节点；另有 ' + skippedUnloaded + ' 个源尚未加载完成，已保留勾选', 'ok');
    } else {
      showToast('已清理失效节点', 'ok');
    }
  });

  $('pickerSearch').addEventListener('input', function(){
    if(PICKER_SEARCH_TIMER) clearTimeout(PICKER_SEARCH_TIMER);
    PICKER_SEARCH_TIMER = setTimeout(function(){
      PICKER_QUERY = $('pickerSearch').value.trim().toLowerCase();
      if(PICKER_QUERY){
        SOURCES.forEach(function(s){
          EXPANDED_GROUPS[s.id] = true;
          if(!SOURCE_NODES[s.id]) ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(){});
        });
      }
      renderPicker();
    }, 150);
  });
  $('pickerExpandAll').addEventListener('click', function(){
    SOURCES.forEach(function(s){
      EXPANDED_GROUPS[s.id] = true;
      if(!SOURCE_NODES[s.id]) ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(){});
    });
    renderPicker();
  });
  $('pickerCollapseAll').addEventListener('click', function(){
    EXPANDED_GROUPS = {};
    renderPicker();
  });

  function renderPicker(){
    var box = $('comboPicker');
    box.innerHTML = '';
    if(!SOURCES.length){
      box.appendChild(el('p', 'muted', '暂无订阅，请先在「订阅管理」创建'));
      updateSelCount();
      updateMissingBanner();
      return;
    }
    SOURCES.forEach(function(s){
      var group = el('div', 'group');
      var head = el('div', 'group-head');
      var nodes = SOURCE_NODES[s.id] || null;
      var filtered = nodes ? nodes.filter(function(n){ return matchNode(n, PICKER_QUERY); }) : [];
      var sel = SEL[s.id] || {};
      var selInGroup = Object.keys(sel).length;

      var all = document.createElement('input');
      all.type = 'checkbox';
      all.checked = nodes && filtered.length > 0 && filtered.every(function(n){ return sel[n.uri]; });
      all.addEventListener('change', function(){
        var apply = function(list){
          var matches = list.filter(function(n){ return matchNode(n, PICKER_QUERY); });
          if(all.checked){
            if(!SEL[s.id]) SEL[s.id] = {};
            matches.forEach(function(n){ SEL[s.id][n.uri] = true; });
          } else if(SEL[s.id]){
            matches.forEach(function(n){ delete SEL[s.id][n.uri]; });
            if(Object.keys(SEL[s.id]).length === 0) delete SEL[s.id];
          }
          DIRTY_COMBO = true;
          renderPicker();
        };
        if(nodes) apply(nodes);
        else ensureSourceNodes(s.id).then(apply).catch(function(e){ showToast(e.message, 'err'); });
      });
      head.appendChild(all);

      var gname = el('span', 'gname', s.name);
      gname.addEventListener('click', function(){
        EXPANDED_GROUPS[s.id] = !EXPANDED_GROUPS[s.id];
        if(EXPANDED_GROUPS[s.id] && !SOURCE_NODES[s.id]){
          ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(e){ showToast(e.message, 'err'); });
        }
        renderPicker();
      });
      head.appendChild(gname);
      head.appendChild(el('span', 'badge', s.type === 'online' ? '在线' : '本地'));
      var selCountSpan = el('span', 'muted', '已选 ' + selInGroup + ' / ' + s.nodeCount);
      head.appendChild(selCountSpan);

      var actions = el('div', 'group-actions');
      var prefIn = document.createElement('input');
      prefIn.className = 'input-sm prefix-input';
      prefIn.placeholder = '节点前缀';
      prefIn.title = '可选：为此订阅源的节点统一加前缀（如 [主] ）';
      prefIn.maxLength = 32;
      prefIn.value = PREFIXES[s.id] || '';
      prefIn.addEventListener('input', function(){
        if(prefIn.value) PREFIXES[s.id] = prefIn.value;
        else delete PREFIXES[s.id];
        DIRTY_COMBO = true;
      });
      actions.appendChild(prefIn);
      var invBtn = el('button', 'sm', '反选');
      invBtn.addEventListener('click', function(){
        var invert = function(list){
          var matches = list.filter(function(n){ return matchNode(n, PICKER_QUERY); });
          if(!SEL[s.id]) SEL[s.id] = {};
          matches.forEach(function(n){
            if(SEL[s.id][n.uri]) delete SEL[s.id][n.uri];
            else SEL[s.id][n.uri] = true;
          });
          if(Object.keys(SEL[s.id]).length === 0) delete SEL[s.id];
          DIRTY_COMBO = true;
          renderPicker();
        };
        if(nodes) invert(nodes);
        else ensureSourceNodes(s.id).then(invert).catch(function(e){ showToast(e.message, 'err'); });
      });
      actions.appendChild(invBtn);

      var isExpanded = Boolean(EXPANDED_GROUPS[s.id]);
      var togBtn = el('button', 'sm', isExpanded ? '收起' : '展开');
      togBtn.addEventListener('click', function(){
        EXPANDED_GROUPS[s.id] = !isExpanded;
        if(EXPANDED_GROUPS[s.id] && !SOURCE_NODES[s.id]){
          ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(e){ showToast(e.message, 'err'); });
        }
        renderPicker();
      });
      actions.appendChild(togBtn);
      head.appendChild(actions);
      group.appendChild(head);

      if(isExpanded){
        var nl = el('div', 'gnodes');
        if(!nodes){
          nl.appendChild(el('p', 'muted', '节点加载中…'));
        } else if(!filtered.length){
          nl.appendChild(el('p', 'muted', PICKER_QUERY ? '无匹配节点' : '该订阅暂无节点'));
        } else {
          var limit = GROUP_LIMITS[s.id] || PAGE_SIZE;
          var shown = Math.min(filtered.length, limit);
          for(var i = 0; i < shown; i++){
            (function(n){
              var row = el('label', 'gnode');
              var cb = document.createElement('input');
              cb.type = 'checkbox';
              cb.checked = !!(SEL[s.id] && SEL[s.id][n.uri]);
              cb.addEventListener('change', function(){
                if(cb.checked){
                  if(!SEL[s.id]) SEL[s.id] = {};
                  SEL[s.id][n.uri] = true;
                } else if(SEL[s.id]){
                  delete SEL[s.id][n.uri];
                  if(Object.keys(SEL[s.id]).length === 0) delete SEL[s.id];
                }
                DIRTY_COMBO = true;
                var curSel = SEL[s.id] || {};
                selCountSpan.textContent = '已选 ' + Object.keys(curSel).length + ' / ' + s.nodeCount;
                all.checked = nodes && filtered.length > 0 && filtered.every(function(item){ return curSel[item.uri]; });
                updateSelCount();
                updateMissingBanner();
              });
              row.appendChild(cb);
              row.appendChild(el('span', 'badge type-' + n.type, n.type));
              row.appendChild(el('span', 'node-name', n.name || n.server));
              row.appendChild(el('span', 'node-addr', n.server + ':' + n.port));
              nl.appendChild(row);
            })(filtered[i]);
          }
          if(filtered.length > shown){
            var more = el('button', 'sm more-btn', '显示更多（已显示 ' + shown + ' / ' + filtered.length + '）');
            more.addEventListener('click', function(){
              GROUP_LIMITS[s.id] = limit + PAGE_SIZE;
              renderPicker();
            });
            nl.appendChild(more);
          }
        }
        group.appendChild(nl);
      }
      box.appendChild(group);
    });
    updateSelCount();
    updateMissingBanner();
  }

  function selectedCount(){
    var total = 0;
    Object.keys(SEL).forEach(function(k){ total += Object.keys(SEL[k]).length; });
    return total;
  }
  function updateSelCount(){
    $('comboSelCount').textContent = '已选 ' + selectedCount();
  }

  function formatUserinfo(raw){
    if(!raw) return '';
    var map = {};
    String(raw).split(';').forEach(function(part){
      var kv = part.trim().split('=');
      if(kv.length === 2) map[kv[0].trim().toLowerCase()] = Number(kv[1]);
    });
    var fmtBytes = function(n){
      if(!isFinite(n) || n <= 0) return '0 B';
      var units = ['B', 'KB', 'MB', 'GB', 'TB'];
      var i = 0;
      while(n >= 1024 && i < units.length - 1){ n /= 1024; i++; }
      return n.toFixed(i >= 3 ? 2 : 1) + ' ' + units[i];
    };
    var pieces = [];
    if(isFinite(map.total) && map.total > 0){
      var used = (isFinite(map.upload) ? map.upload : 0) + (isFinite(map.download) ? map.download : 0);
      pieces.push('流量 ' + fmtBytes(used) + ' / ' + fmtBytes(map.total));
    }
    if(isFinite(map.expire) && map.expire > 0){
      pieces.push('到期 ' + new Date(map.expire * 1000).toLocaleDateString('zh-CN'));
    }
    return pieces.join(' · ');
  }

  function renderRenameRules(){
    var box = $('comboRenameList');
    if(!box) return;
    box.innerHTML = '';
    if(!RENAME_RULES.length){
      box.appendChild(el('div', 'muted', '暂无改名规则'));
      return;
    }
    RENAME_RULES.forEach(function(r, idx){
      var row = el('div', 'rename-row');
      var fIn = document.createElement('input');
      fIn.className = 'input-sm';
      fIn.placeholder = '查找文本或正则';
      fIn.value = r.find || '';
      fIn.addEventListener('input', function(){ r.find = fIn.value; DIRTY_COMBO = true; });
      var rIn = document.createElement('input');
      rIn.className = 'input-sm';
      rIn.placeholder = '替换为（可留空）';
      rIn.value = r.replace || '';
      rIn.addEventListener('input', function(){ r.replace = rIn.value; DIRTY_COMBO = true; });
      var reWrap = document.createElement('label');
      reWrap.className = 'check-inline';
      var reChk = document.createElement('input');
      reChk.type = 'checkbox';
      reChk.checked = Boolean(r.regex);
      reChk.addEventListener('change', function(){ r.regex = reChk.checked; DIRTY_COMBO = true; });
      reWrap.appendChild(reChk);
      reWrap.appendChild(el('span', null, '正则'));
      var del = el('button', 'sm danger', '删');
      del.type = 'button';
      del.addEventListener('click', function(){
        RENAME_RULES.splice(idx, 1);
        DIRTY_COMBO = true;
        renderRenameRules();
      });
      row.appendChild(fIn);
      row.appendChild(rIn);
      row.appendChild(reWrap);
      row.appendChild(del);
      box.appendChild(row);
    });
  }
  if($('addRenameBtn')){
    $('addRenameBtn').addEventListener('click', function(){
      RENAME_RULES.push({ find: '', replace: '', regex: false });
      DIRTY_COMBO = true;
      renderRenameRules();
    });
  }

  $('comboName').addEventListener('input', function(){ DIRTY_COMBO = true; });
  $('comboDedupe').addEventListener('change', function(){ DIRTY_COMBO = true; });
  $('comboFilterInfo').addEventListener('change', function(){ DIRTY_COMBO = true; });
  $('comboCustomRules').addEventListener('input', function(){ DIRTY_COMBO = true; });
  $('comboSort').addEventListener('change', function(){ DIRTY_COMBO = true; });
  $('comboExpires').addEventListener('input', function(){ DIRTY_COMBO = true; });

  function makeLinkPicker(combo){
    var outer = el('div');
    var wrap = el('div', 'link-row');
    var sel = document.createElement('select');
    sel.className = 'select-sm';
    sel.title = '选择订阅格式';
    LINK_TYPES.forEach(function(t){
      var opt = document.createElement('option');
      opt.value = t.key;
      opt.textContent = t.label;
      sel.appendChild(opt);
    });
    sel.value = PREF_FORMAT;
    sel.addEventListener('change', function(){
      setPrefFormat(sel.value);
      document.querySelectorAll('.js-fmt-select').forEach(function(other){
        if(other !== sel) other.value = PREF_FORMAT;
      });
    });
    sel.classList.add('js-fmt-select');

    var copyBtn = el('button', 'sm primary', '复制链接');
    copyBtn.addEventListener('click', function(){
      var base = (combo.links && combo.links[sel.value]) || (combo.links && combo.links.base64) || '';
      var link = applyLinkOpts(base, sel.value);
      if(link) copyText(link, copyBtn);
    });

    var qrBtn = el('button', 'sm', '二维码');
    qrBtn.addEventListener('click', function(){
      var base = (combo.links && combo.links[sel.value]) || (combo.links && combo.links.base64) || '';
      var link = applyLinkOpts(base, sel.value);
      var label = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].textContent : '';
      if(link) openQrModal(combo.name + ' · ' + label, link);
    });

    var optsPanel = el('div', 'link-opts-panel hidden');
    var rulesSel = document.createElement('select');
    rulesSel.className = 'select-sm';
    [['full', '完整规则'], ['lite', '精简内嵌']].forEach(function(pair){
      var o = document.createElement('option'); o.value = pair[0]; o.textContent = pair[1]; rulesSel.appendChild(o);
    });
    rulesSel.value = LINK_OPTS.rules;
    rulesSel.addEventListener('change', function(){ LINK_OPTS.rules = rulesSel.value; saveLinkOpts(); });

    var mirrorSel = document.createElement('select');
    mirrorSel.className = 'select-sm';
    [['jsdelivr', 'jsDelivr镜像'], ['ghfast', 'ghfast镜像'], ['self', '本站缓存']].forEach(function(pair){
      var o = document.createElement('option'); o.value = pair[0]; o.textContent = pair[1]; mirrorSel.appendChild(o);
    });
    mirrorSel.value = LINK_OPTS.mirror;
    mirrorSel.addEventListener('change', function(){ LINK_OPTS.mirror = mirrorSel.value; saveLinkOpts(); });

    var grpSel = document.createElement('select');
    grpSel.className = 'select-sm';
    [['default', '默认组'], ['region', '地区分组']].forEach(function(pair){
      var o = document.createElement('option'); o.value = pair[0]; o.textContent = pair[1]; grpSel.appendChild(o);
    });
    grpSel.value = LINK_OPTS.groups;
    grpSel.addEventListener('change', function(){ LINK_OPTS.groups = grpSel.value; saveLinkOpts(); });

    var adLabel = el('label', 'check-inline');
    var adCb = document.createElement('input');
    adCb.type = 'checkbox';
    adCb.checked = Boolean(LINK_OPTS.adblock);
    adCb.addEventListener('change', function(){ LINK_OPTS.adblock = adCb.checked; saveLinkOpts(); });
    adLabel.appendChild(adCb);
    adLabel.appendChild(el('span', null, '去广告'));

    optsPanel.appendChild(rulesSel);
    optsPanel.appendChild(mirrorSel);
    optsPanel.appendChild(grpSel);
    optsPanel.appendChild(adLabel);

    var optsBtn = el('button', 'sm', '参数');
    optsBtn.title = '配置规则模式、镜像、地区分组与去广告参数（全局记忆）';
    optsBtn.addEventListener('click', function(){
      rulesSel.value = LINK_OPTS.rules;
      mirrorSel.value = LINK_OPTS.mirror;
      grpSel.value = LINK_OPTS.groups;
      adCb.checked = Boolean(LINK_OPTS.adblock);
      optsPanel.classList.toggle('hidden');
    });

    wrap.appendChild(sel);
    wrap.appendChild(copyBtn);
    wrap.appendChild(qrBtn);
    wrap.appendChild(optsBtn);
    outer.appendChild(wrap);
    outer.appendChild(optsPanel);
    return outer;
  }

  $('comboPreviewBtn').addEventListener('click', function(){
    var box = $('comboPreviewBox');
    var dedupe = $('comboDedupe').checked;
    var needIds = {};
    var needAll = RULES.some(function(r){ return r.sourceId === '*'; });
    if(needAll){
      SOURCES.forEach(function(s){ if(!SOURCE_NODES[s.id]) needIds[s.id] = true; });
    } else {
      Object.keys(SEL).forEach(function(sid){ if(!SOURCE_NODES[sid]) needIds[sid] = true; });
      RULES.forEach(function(r){ if(r.sourceId && r.sourceId !== '*' && !SOURCE_NODES[r.sourceId]) needIds[r.sourceId] = true; });
    }
    var toLoad = Object.keys(needIds);
    var btn = $('comboPreviewBtn');
    btn.disabled = true; btn.textContent = '计算中…';
    Promise.all(toLoad.map(function(id){ return ensureSourceNodes(id).catch(function(){ return []; }); }))
      .then(function(){
        var out = [];
        var seenUri = {};
        var seenEp = {};
        var missing = 0;
        var pushNode = function(node, sid){
          if(seenUri[node.uri]) return;
          if(dedupe){
            var ep = node.type + '|' + (node.server || '').toLowerCase() + '|' + node.port;
            if(seenEp[ep]) return;
            seenEp[ep] = true;
          }
          seenUri[node.uri] = true;
          var pref = PREFIXES[sid] || '';
          out.push(pref ? Object.assign({}, node, { name: pref + (node.name || node.server) }) : node);
        };
        Object.keys(SEL).forEach(function(sid){
          var nodes = SOURCE_NODES[sid];
          var uris = Object.keys(SEL[sid]);
          if(!nodes){ missing += uris.length; return; }
          var byUri = {};
          nodes.forEach(function(n){ if(!byUri[n.uri]) byUri[n.uri] = n; });
          uris.forEach(function(u){ if(!byUri[u]) missing++; else pushNode(byUri[u], sid); });
        });
        RULES.forEach(function(rule){
          var targets = rule.sourceId === '*' ? SOURCES : SOURCES.filter(function(s){ return s.id === rule.sourceId; });
          targets.forEach(function(s){
            var nodes = SOURCE_NODES[s.id] || [];
            matchRuleNodesLocal(nodes, rule).forEach(function(n){ pushNode(n, s.id); });
          });
        });
        var sortMode = $('comboSort').value || 'manual';
        if(sortMode === 'name'){
          out.sort(function(a, b){ return (a.name || '').localeCompare(b.name || '', 'zh-CN'); });
        }

        box.innerHTML = '';
        box.classList.remove('hidden');
        var head = el('div', 'preview-head');
        head.appendChild(el('strong', null, '最终节点预览（共 ' + out.length + ' 个' + (missing ? '，失效 ' + missing + ' 个' : '') + (dedupe ? '，已去重' : '') + '）'));
        var closeBtn = el('button', 'sm', '收起');
        closeBtn.addEventListener('click', function(){ box.classList.add('hidden'); });
        head.appendChild(closeBtn);
        box.appendChild(head);
        if(out.length){
          var proto = el('div', 'proto-summary');
          renderProtoSummary(proto, out);
          box.appendChild(proto);
          var list = el('div', 'gnodes');
          var limit = Math.min(out.length, 50);
          for(var i = 0; i < limit; i++) list.appendChild(readonlyNode(out[i]));
          if(out.length > limit) list.appendChild(el('div', 'muted', '仅预览前 50 个，实际导出共 ' + out.length + ' 个'));
          box.appendChild(list);
        } else {
          box.appendChild(el('div', 'muted', '当前选择与规则未匹配到任何节点'));
        }
      })
      .finally(function(){ btn.disabled = false; btn.textContent = '预览最终节点'; });
  });

  function createCombo(){
    var items = [];
    Object.keys(SEL).forEach(function(sid){
      var uris = Object.keys(SEL[sid]);
      if(uris.length) items.push({ sourceId: sid, uris: uris });
    });
    var rules = RULES.filter(function(r){ return Boolean(r.sourceId); });
    if(!items.length && !rules.length){
      showToast('请至少勾选一个节点或添加一条筛选规则', 'err');
      return;
    }
    var btn = $('comboCreate');
    if(btn.disabled) return;
    var name = $('comboName').value.trim();
    var dedupe = $('comboDedupe').checked;
    var filterInfoNodes = $('comboFilterInfo').checked;
    var customRules = $('comboCustomRules').value;
    var renameRules = RENAME_RULES.filter(function(r){ return r && r.find; });
    var sortMode = $('comboSort').value || 'manual';
    var expRaw = $('comboExpires').value;
    var expiresAt = expRaw ? new Date(expRaw).getTime() : null;
    if(expiresAt && !isFinite(expiresAt)) expiresAt = null;
    var msg = $('comboMsg');
    var editing = EDITING_ID;
    var path = editing ? ('/api/combos/' + editing) : '/api/combos';
    var method = editing ? 'PUT' : 'POST';
    btn.disabled = true;
    msg.textContent = editing ? '保存中…' : '生成中…'; msg.className = 'msg';
    api(path, {
      method: method,
      body: JSON.stringify({
        name: name,
        items: items,
        rules: rules,
        dedupe: dedupe,
        filterInfoNodes: filterInfoNodes,
        renameRules: renameRules,
        customRules: customRules,
        prefixes: PREFIXES,
        sortMode: sortMode,
        expiresAt: expiresAt
      })
    }).then(function(d){
      var box = $('comboNewLinks');
      box.innerHTML = '';
      NEW_LINK_COMBO_ID = d.id;
      box.appendChild(el('div', 'links-title', '组合订阅「' + d.name + '」' + (editing ? '已更新' : '已生成') + '（' + d.nodeCount + ' 个节点）'));
      box.appendChild(makeLinkPicker(d));
      closeComboModal(true);
      syncCombo(d);
      showToast(editing ? '组合订阅已更新' : '组合订阅已生成', 'ok');
    }).catch(function(e){ msg.textContent = e.message; msg.className = 'msg err'; })
      .finally(function(){ btn.disabled = false; });
  }
  $('comboCreate').addEventListener('click', createCombo);
  $('comboCancel').addEventListener('click', function(){ closeComboModal(false); });
  $('comboModalClose').addEventListener('click', function(){ closeComboModal(false); });
  $('openNewComboBtn').addEventListener('click', function(){
    resetComboEdit();
    $('comboMsg').textContent = ''; $('comboMsg').className = 'msg';
    openComboModal();
  });

  function toDatetimeLocal(ts){
    if(!ts) return '';
    var d = new Date(ts);
    if(isNaN(d.getTime())) return '';
    var pad = function(n){ return n < 10 ? ('0' + n) : String(n); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function startEditCombo(c){
    EDITING_ID = c.id;
    DIRTY_COMBO = false;
    $('comboName').value = c.name || '';
    $('comboDedupe').checked = Boolean(c.dedupe);
    $('comboFilterInfo').checked = Boolean(c.filterInfoNodes);
    $('comboCustomRules').value = c.customRules || '';
    RENAME_RULES = (c.renameRules || []).map(function(r){
      return { find: r.find || '', replace: r.replace || '', regex: Boolean(r.regex) };
    });
    $('comboSort').value = c.sortMode || 'manual';
    $('comboExpires').value = toDatetimeLocal(c.expiresAt);
    PREFIXES = Object.assign({}, c.prefixes || {});
    SEL = {};
    (c.items || []).forEach(function(it){
      if(!it || !it.sourceId || !it.uris || !it.uris.length) return;
      SEL[it.sourceId] = {};
      EXPANDED_GROUPS[it.sourceId] = true;
      it.uris.forEach(function(u){ SEL[it.sourceId][u] = true; });
    });
    RULES = (c.rules || []).map(function(r){
      return {
        sourceId: r.sourceId || '*',
        include: r.include || '',
        exclude: r.exclude || '',
        types: (r.types || []).slice()
      };
    });
    $('comboFormTitle').textContent = '编辑组合订阅';
    $('comboCreate').textContent = '保存修改';
    $('comboMsg').textContent = ''; $('comboMsg').className = 'msg';
    openComboModal();
  }

  function resetComboEdit(){
    EDITING_ID = null;
    DIRTY_COMBO = false;
    SEL = {};
    RULES = [];
    RENAME_RULES = [];
    PREFIXES = {};
    $('comboName').value = '';
    $('comboDedupe').checked = false;
    $('comboFilterInfo').checked = false;
    $('comboCustomRules').value = '';
    $('comboSort').value = 'manual';
    $('comboExpires').value = '';
    $('comboFormTitle').textContent = '新建组合订阅';
    $('comboCreate').textContent = '生成组合订阅';
    $('comboPreviewBox').classList.add('hidden');
    $('comboMsg').textContent = ''; $('comboMsg').className = 'msg';
    renderPicker();
    renderRules();
    renderRenameRules();
  }

  function loadCombos(){
    api('/api/combos').then(function(list){
      COMBOS = list || [];
      $('comboCount').textContent = COMBOS.length;
      renderStats();
      renderCombos();
    }).catch(function(e){
      var box = $('comboList'); box.innerHTML = '';
      box.appendChild(el('p', 'muted', e.message));
    });
  }

  function syncCombo(d, oldId){
    var targetId = oldId || d.id;
    var i = -1;
    for(var k = 0; k < COMBOS.length; k++){ if(COMBOS[k].id === targetId){ i = k; break; } }
    if(i >= 0) COMBOS[i] = d; else COMBOS.unshift(d);
    $('comboCount').textContent = COMBOS.length;
    renderStats();
    renderCombos();
  }

  function renderCombos(){
    var box = $('comboList');
    box.innerHTML = '';
    if(!COMBOS.length){ box.appendChild(el('p', 'muted', '暂无组合订阅')); return; }
    COMBOS.forEach(function(c){
      var card = el('div', 'sub' + (c.enabled === false ? ' sub-paused' : ''));
      var head = el('div', 'sub-head');
      head.appendChild(el('strong', null, c.name));
      if(c.enabled === false) head.appendChild(el('span', 'badge err', '已暂停'));
      if(c.expiresAt){
        var expired = Date.now() > c.expiresAt;
        head.appendChild(el('span', expired ? 'badge err' : 'badge warn', expired ? '已过期' : ('到期 ' + new Date(c.expiresAt).toLocaleDateString('zh-CN'))));
      }
      if(c.rules && c.rules.length) head.appendChild(el('span', 'badge', '规则 ×' + c.rules.length));
      if(c.dedupe) head.appendChild(el('span', 'badge', '已去重'));
      if(c.filterInfoNodes) head.appendChild(el('span', 'badge', '已滤伪节点'));
      if(c.renameRules && c.renameRules.length) head.appendChild(el('span', 'badge', '改名 ×' + c.renameRules.length));
      if(c.customRules) head.appendChild(el('span', 'badge', '自定义规则'));
      if(c.sortMode === 'region') head.appendChild(el('span', 'badge', '地区排序'));
      else if(c.sortMode === 'name') head.appendChild(el('span', 'badge', '名称排序'));
      if(c.missingCount > 0){
        var missBtn = el('button', 'badge warn badge-btn', '失效 ' + c.missingCount);
        missBtn.title = '点击编辑并清理失效节点';
        missBtn.addEventListener('click', function(){ startEditCombo(c); });
        head.appendChild(missBtn);
      }
      var cMeta = c.nodeCount + ' 个节点 · ' + new Date(c.createdAt).toLocaleString('zh-CN');
      if(c.accessCount > 0) cMeta += ' · 访问 ' + c.accessCount + ' 次';
      head.appendChild(el('span', 'muted', cMeta));
      card.appendChild(head);

      var actRow = el('div', 'sub-actions');
      actRow.appendChild(makeLinkPicker(c));

      var btns = el('div', 'sub-btns');
      var tog = el('button', 'sm', c.enabled === false ? '启用' : '暂停');
      tog.addEventListener('click', function(){ toggleCombo(c); });
      btns.appendChild(tog);

      var logsBtn = el('button', 'sm', '日志');
      logsBtn.addEventListener('click', function(){ openLogsModal(c); });
      btns.appendChild(logsBtn);

      var rot = el('button', 'sm', '重置链接');
      rot.addEventListener('click', function(){
        showConfirm('重置组合「' + c.name + '」的订阅链接？旧链接将立即失效', { danger: true, okText: '重置链接' })
          .then(function(ok){ if(ok) rotateCombo(c.id); });
      });
      btns.appendChild(rot);

      var edit = el('button', 'sm', '编辑');
      edit.addEventListener('click', function(){ startEditCombo(c); });
      btns.appendChild(edit);

      var del = el('button', 'sm danger', '删除');
      del.addEventListener('click', function(){
        showConfirm('删除组合订阅「' + c.name + '」？链接会立即失效', { danger: true, okText: '删除' })
          .then(function(ok){ if(ok) removeCombo(c.id); });
      });
      btns.appendChild(del);

      actRow.appendChild(btns);
      card.appendChild(actRow);
      box.appendChild(card);
    });
  }

  function toggleCombo(c){
    api('/api/combos/' + c.id + '/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled: c.enabled === false })
    }).then(function(d){
      syncCombo(d);
      showToast(d.enabled ? '已启用订阅链接' : '已暂停订阅链接', 'ok');
    }).catch(function(e){ showToast(e.message, 'err'); });
  }

  function rotateCombo(id){
    api('/api/combos/' + id + '/rotate', { method: 'POST' })
      .then(function(d){
        if(NEW_LINK_COMBO_ID === id){
          NEW_LINK_COMBO_ID = d.id;
          var box = $('comboNewLinks');
          box.innerHTML = '';
          box.appendChild(el('div', 'links-title', '组合订阅「' + d.name + '」已重置链接'));
          box.appendChild(makeLinkPicker(d));
        }
        syncCombo(d, id);
        showToast('已生成新订阅链接，旧链接已失效', 'ok');
      })
      .catch(function(e){ showToast(e.message, 'err'); });
  }

  function removeCombo(id){
    api('/api/combos/' + id, { method: 'DELETE' }).then(function(){
      if(EDITING_ID === id) resetComboEdit();
      if(NEW_LINK_COMBO_ID === id){
        NEW_LINK_COMBO_ID = null;
        $('comboNewLinks').innerHTML = '';
      }
      COMBOS = COMBOS.filter(function(c){ return c.id !== id; });
      $('comboCount').textContent = COMBOS.length;
      renderStats();
      renderCombos();
      showToast('已删除组合订阅', 'ok');
    }).catch(function(e){ showToast(e.message, 'err'); });
  }

  /* ----------------------------- 访问日志弹窗 ----------------------------- */

  function openLogsModal(combo){
    $('logsTitle').textContent = '访问日志 · ' + (combo.name || combo.id);
    var body = $('logsBody');
    body.innerHTML = '';
    body.appendChild(el('div', 'muted', '加载中…'));
    $('logsModal').classList.remove('hidden');
    syncBodyScrollLock();
    api('/api/combos/' + combo.id + '/logs').then(function(list){
      body.innerHTML = '';
      if(!list || !list.length){
        body.appendChild(el('div', 'muted', '暂无访问记录'));
        return;
      }
      list.forEach(function(item){
        var row = el('div', 'log-row');
        row.appendChild(el('span', 'badge', item.target || 'base64'));
        row.appendChild(el('span', item.status === 304 ? 'badge' : 'badge ok', String(item.status || 200)));
        row.appendChild(el('span', 'muted', new Date(item.createdAt).toLocaleString('zh-CN')));
        if(item.ip) row.appendChild(el('span', 'muted', item.ip));
        var uaEl = el('span', 'log-ua', item.userAgent || '-');
        if(item.userAgent) uaEl.title = item.userAgent;
        row.appendChild(uaEl);
        body.appendChild(row);
      });
    }).catch(function(e){
      body.innerHTML = '';
      body.appendChild(el('div', 'err-text', (e && e.message) || '加载失败'));
    });
  }
  $('logsClose').addEventListener('click', function(){ hideModalEl('logsModal'); });

  /* ----------------------------- 二维码弹窗 ----------------------------- */

  function openQrModal(title, url){
    try {
      var svg = QR.toSvg(url, 220);
      var bytes = new TextEncoder().encode(svg);
      var bin = '';
      for(var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      $('qrImg').src = 'data:image/svg+xml;base64,' + btoa(bin);
      $('qrTitle').textContent = title || '订阅二维码';
      $('qrUrl').value = url;
      openModalEl('qrModal');
    } catch(e) {
      showToast((e && e.message) || '生成二维码失败', 'err');
    }
  }
  $('qrClose').addEventListener('click', function(){ hideModalEl('qrModal'); });
  $('qrCopy').addEventListener('click', function(){
    var url = $('qrUrl').value;
    if(url) copyText(url, $('qrCopy'));
  });

  /* ----------------------------- 修改密码弹窗 ----------------------------- */

  $('passBtn').addEventListener('click', function(){
    $('passUser').value = CURRENT_USER || 'admin';
    $('oldPass').value = '';
    $('newPass').value = '';
    $('newPass2').value = '';
    $('passMsg').textContent = '';
    openModalEl('passModal');
  });
  $('passClose').addEventListener('click', function(){ hideModalEl('passModal'); });
  $('passForm').addEventListener('submit', function(e){
    e.preventDefault();
    var msg = $('passMsg');
    var username = $('passUser').value.trim();
    var oldPassword = $('oldPass').value;
    var p1 = $('newPass').value;
    var p2 = $('newPass2').value;
    if(!username){ msg.textContent = '用户名不能为空'; msg.className = 'msg err'; return; }
    if(!oldPassword){ msg.textContent = '请输入当前密码'; msg.className = 'msg err'; return; }
    if(p1.length < 8){ msg.textContent = '新密码至少 8 位'; msg.className = 'msg err'; return; }
    if(p1 !== p2){ msg.textContent = '两次新密码不一致'; msg.className = 'msg err'; return; }
    msg.textContent = '保存中…'; msg.className = 'msg';
    api('/api/password', {
      method: 'POST',
      body: JSON.stringify({ username: username, oldPassword: oldPassword, newPassword: p1 })
    }).then(function(d){
      CURRENT_USER = (d && d.user) || username;
      $('who').textContent = CURRENT_USER;
      msg.textContent = '修改成功'; msg.className = 'msg ok';
      setTimeout(function(){ hideModalEl('passModal'); }, 800);
    }).catch(function(err){
      msg.textContent = err.message; msg.className = 'msg err';
    });
  });

  /* ----------------------------- 备份/恢复弹窗 ----------------------------- */

  $('backupBtn').addEventListener('click', function(){
    $('backupMsg').textContent = '';
    $('importFile').value = '';
    openModalEl('backupModal');
  });
  $('backupClose').addEventListener('click', function(){ hideModalEl('backupModal'); });

  $('exportBtn').addEventListener('click', function(){
    var msg = $('backupMsg');
    msg.textContent = '正在导出…'; msg.className = 'msg';
    api('/api/backup').then(function(data){
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'subs-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      msg.textContent = '导出成功'; msg.className = 'msg ok';
    }).catch(function(e){ msg.textContent = e.message; msg.className = 'msg err'; });
  });

  $('importBtn').addEventListener('click', function(){
    var msg = $('backupMsg');
    var fileInput = $('importFile');
    var file = fileInput.files && fileInput.files[0];
    if(!file){ msg.textContent = '请先选择 JSON 备份文件'; msg.className = 'msg err'; return; }
    var mode = $('importMode').value;
    var doImport = function(){
      msg.textContent = '导入中…'; msg.className = 'msg';
      file.text().then(function(txt){
        var parsed = JSON.parse(txt);
        return api('/api/backup', { method: 'POST', body: JSON.stringify({ mode: mode, data: parsed }) });
      }).then(function(res){
        SOURCE_NODES = {};
        SEL = {};
        NEW_LINK_COMBO_ID = null;
        $('comboNewLinks').innerHTML = '';
        if(EDITING_SOURCE_ID) resetSourceEdit();
        if(EDITING_ID) resetComboEdit();
        loadSources();
        loadCombos();
        msg.textContent = '导入成功：' + res.sourcesCount + ' 个订阅，' + res.combosCount + ' 个组合';
        msg.className = 'msg ok';
      }).catch(function(e){
        msg.textContent = (e && e.message) || '导入失败';
        msg.className = 'msg err';
      });
    };
    if(mode === 'replace'){
      showConfirm('全量替换将清空当前所有订阅和组合订阅，确认继续？', { danger: true, okText: '确认替换' })
        .then(function(ok){ if(ok) doImport(); });
    } else {
      doImport();
    }
  });

  function copyText(text, btn, toastMsg){
    function done(){
      flash(btn, '已复制');
      showToast(toastMsg || '链接已复制到剪贴板', 'ok');
    }
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(done, function(){ fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done){
    var t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    try { document.execCommand('copy'); } catch(e) {}
    document.body.removeChild(t);
    done();
  }
  function flash(btn, msg){
    var old = btn.textContent;
    btn.textContent = msg;
    btn.disabled = true;
    setTimeout(function(){ btn.textContent = old; btn.disabled = false; }, 1200);
  }

  api('/api/session').then(function(d){
    if(d && d.needsSetup) showSetup(Boolean(d.requiresSetupToken));
    else if(d && d.authenticated) showApp(d.user);
    else showLogin();
  }).catch(function(){ showLogin(); });
})();`;
