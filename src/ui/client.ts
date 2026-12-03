export const UI_JS = `(function(){
  var SRC_TYPE = 'local';
  var SOURCES = [];
  var SOURCE_NODES = {};
  var SOURCE_LOADING = {};
  var COMBOS = [];
  var SEL = {};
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

  function $(id){ return document.getElementById(id); }
  function el(tag, cls, text){
    var e = document.createElement(tag);
    if(cls) e.className = cls;
    if(text != null) e.textContent = text;
    return e;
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
    $('who').textContent = CURRENT_USER ? ('已登录：' + CURRENT_USER) : '';
    setTab('subs', true);
    loadSources();
    loadCombos();
  }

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
        if(!confirm('正在编辑订阅且有未保存的修改，确定切换标签并放弃修改？')) return;
        resetSourceEdit();
      }
      if(CURRENT_TAB === 'combos' && EDITING_ID && DIRTY_COMBO){
        if(!confirm('正在编辑组合订阅且有未保存的修改，确定切换标签并放弃修改？')) return;
        resetComboEdit();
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
    var editing = EDITING_SOURCE_ID;
    var path = editing ? ('/api/sources/' + editing) : '/api/sources';
    var method = editing ? 'PUT' : 'POST';
    msg.textContent = editing ? '保存中…' : '创建中…'; msg.className = 'msg';
    api(path, { method: method, body: JSON.stringify(body) }).then(function(d){
      msg.textContent = editing ? '已保存' : '创建成功'; msg.className = 'msg ok';
      resetSourceEdit();
      upsertSource(d);
      loadCombos();
    }).catch(function(e){ msg.textContent = e.message; msg.className = 'msg err'; });
  }
  $('srcCreate').addEventListener('click', createSource);
  $('srcCancel').addEventListener('click', function(){ resetSourceEdit(); });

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
        box.appendChild(el('div', 'err-text', '忽略 ' + errors.length + ' 条无效行'));
      }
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
      $('srcCancel').classList.remove('hidden');
      $('srcPreviewBox').classList.add('hidden');
      msg.textContent = ''; msg.className = 'msg';
      setTab('subs', true);
      if($('srcName') && $('srcName').scrollIntoView) $('srcName').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    if(s.type === 'online' || SOURCE_NODES[s.id]){
      finish(SOURCE_NODES[s.id] || []);
    } else {
      msg.textContent = '加载节点中…'; msg.className = 'msg';
      ensureSourceNodes(s.id).then(finish).catch(function(e){
        msg.textContent = e.message; msg.className = 'msg err';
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
    $('srcCancel').classList.add('hidden');
    $('srcPreviewBox').classList.add('hidden');
    setSrcType('local');
  }

  function loadSources(){
    api('/api/sources').then(function(list){
      SOURCES = list || [];
      $('srcCount').textContent = SOURCES.length;
      renderSources();
      if(CURRENT_TAB === 'combos') renderPicker();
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
      lastError: d.lastError || null
    };
    var i = -1;
    for(var k = 0; k < SOURCES.length; k++){ if(SOURCES[k].id === d.id){ i = k; break; } }
    if(i >= 0) SOURCES[i] = summary; else SOURCES.unshift(summary);
    $('srcCount').textContent = SOURCES.length;
    renderSources();
    if(CURRENT_TAB === 'combos') renderPicker();
  }

  function readonlyNode(n){
    var row = el('div', 'gnode');
    row.appendChild(el('span', 'badge type-' + n.type, n.type));
    row.appendChild(el('span', 'node-name', n.name || n.server));
    row.appendChild(el('span', 'node-addr', n.server + ':' + n.port));
    return row;
  }

  function renderNodePage(container, nodes, limit){
    container.innerHTML = '';
    var shown = Math.min(nodes.length, limit);
    for(var i = 0; i < shown; i++) container.appendChild(readonlyNode(nodes[i]));
    if(nodes.length > shown){
      var more = el('button', 'sm more-btn', '显示更多（已显示 ' + shown + ' / ' + nodes.length + '）');
      more.addEventListener('click', function(){ renderNodePage(container, nodes, limit + PAGE_SIZE); });
      container.appendChild(more);
    }
  }

  function renderSources(){
    var box = $('srcList');
    box.innerHTML = '';
    if(!SOURCES.length){ box.appendChild(el('p', 'muted', '暂无订阅，请先创建一个')); return; }
    SOURCES.forEach(function(s){
      var card = el('div', 'sub');
      var head = el('div', 'sub-head');
      head.appendChild(el('strong', null, s.name));
      head.appendChild(el('span', 'badge', s.type === 'online' ? '在线' : '本地'));
      if(s.lastError) head.appendChild(el('span', 'badge err', '刷新异常'));
      head.appendChild(el('span', 'muted', s.nodeCount + ' 个节点 · ' + new Date(s.updatedAt).toLocaleString('zh-CN')));
      if(s.type === 'online'){
        var rb = el('button', 'sm', '刷新');
        rb.addEventListener('click', function(){ refreshSource(s.id, rb); });
        head.appendChild(rb);
      }
      var edit = el('button', 'sm', '编辑');
      edit.addEventListener('click', function(){ startEditSource(s); });
      head.appendChild(edit);
      var del = el('button', 'sm danger', '删除');
      del.addEventListener('click', function(){ if(confirm('删除订阅「' + s.name + '」？')) removeSource(s.id); });
      head.appendChild(del);
      card.appendChild(head);
      if(s.type === 'online' && s.url){ card.appendChild(el('div', 'muted', 'URL：' + s.url)); }
      if(s.lastError){ card.appendChild(el('div', 'err-text', '上次刷新失败：' + s.lastError)); }

      var d = document.createElement('details');
      var sum = document.createElement('summary');
      sum.textContent = '查看节点 (' + s.nodeCount + ')';
      d.appendChild(sum);
      var nl = el('div', 'gnodes');
      d.appendChild(nl);
      d.addEventListener('toggle', function(){
        if(!d.open) return;
        if(SOURCE_NODES[s.id]){
          renderNodePage(nl, SOURCE_NODES[s.id], PAGE_SIZE);
        } else {
          nl.innerHTML = '';
          nl.appendChild(el('div', 'muted', '加载中…'));
          ensureSourceNodes(s.id).then(function(nodes){
            renderNodePage(nl, nodes, PAGE_SIZE);
          }).catch(function(e){
            nl.innerHTML = '';
            nl.appendChild(el('div', 'err-text', e.message));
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
      .then(function(d){ upsertSource(d); loadCombos(); })
      .catch(function(e){
        alert(e.message);
        loadSources();
      })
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
        alert('刷新完成：成功 ' + d.refreshed + ' 个，失败 ' + d.failed + ' 个');
      })
      .catch(function(e){ alert(e.message); })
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
        renderSources();
        if(CURRENT_TAB === 'combos') renderPicker();
        loadCombos();
      })
      .catch(function(e){ alert(e.message); });
  }

  /* ----------------------------- 组合选择器（按需加载 + 搜索 + 分页） ----------------------------- */

  function prefetchNeededForPicker(){
    // 订阅数量不多时自动后台预加载前 8 个，大库则按需展开加载
    var toLoad = [];
    if(SOURCES.length <= 8){
      SOURCES.forEach(function(s){ if(!SOURCE_NODES[s.id]) toLoad.push(s.id); });
    } else {
      Object.keys(SEL).forEach(function(sid){ if(!SOURCE_NODES[sid]) toLoad.push(sid); });
    }
    if(toLoad.length){
      Promise.all(toLoad.map(function(id){ return ensureSourceNodes(id).catch(function(){ return []; }); }))
        .then(function(){ if(CURRENT_TAB === 'combos') renderPicker(); });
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
    Object.keys(SEL).forEach(function(sid){
      var nodes = SOURCE_NODES[sid];
      if(!nodes){ delete SEL[sid]; return; }
      var set = {};
      nodes.forEach(function(n){ set[n.uri] = true; });
      Object.keys(SEL[sid]).forEach(function(uri){ if(!set[uri]) delete SEL[sid][uri]; });
      if(Object.keys(SEL[sid]).length === 0) delete SEL[sid];
    });
    DIRTY_COMBO = true;
    renderPicker();
  });

  $('pickerSearch').addEventListener('input', function(){
    PICKER_QUERY = $('pickerSearch').value.trim().toLowerCase();
    if(PICKER_QUERY){
      SOURCES.forEach(function(s){
        EXPANDED_GROUPS[s.id] = true;
        if(!SOURCE_NODES[s.id]) ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(){});
      });
    }
    renderPicker();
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
        else ensureSourceNodes(s.id).then(apply).catch(function(e){ alert(e.message); });
      });
      head.appendChild(all);

      var gname = el('span', 'gname', s.name);
      gname.addEventListener('click', function(){
        EXPANDED_GROUPS[s.id] = !EXPANDED_GROUPS[s.id];
        if(EXPANDED_GROUPS[s.id] && !SOURCE_NODES[s.id]){
          ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(e){ alert(e.message); });
        }
        renderPicker();
      });
      head.appendChild(gname);
      head.appendChild(el('span', 'badge', s.type === 'online' ? '在线' : '本地'));
      head.appendChild(el('span', 'muted', '已选 ' + selInGroup + ' / ' + s.nodeCount));

      var actions = el('div', 'group-actions');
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
        else ensureSourceNodes(s.id).then(invert).catch(function(e){ alert(e.message); });
      });
      actions.appendChild(invBtn);

      var isExpanded = Boolean(EXPANDED_GROUPS[s.id]);
      var togBtn = el('button', 'sm', isExpanded ? '收起' : '展开');
      togBtn.addEventListener('click', function(){
        EXPANDED_GROUPS[s.id] = !isExpanded;
        if(EXPANDED_GROUPS[s.id] && !SOURCE_NODES[s.id]){
          ensureSourceNodes(s.id).then(function(){ renderPicker(); }).catch(function(e){ alert(e.message); });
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
                updateSelCount();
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

  $('comboName').addEventListener('input', function(){ DIRTY_COMBO = true; });

  function createCombo(){
    var items = [];
    Object.keys(SEL).forEach(function(sid){
      var uris = Object.keys(SEL[sid]);
      if(uris.length) items.push({ sourceId: sid, uris: uris });
    });
    if(!items.length){ alert('请至少勾选一个节点'); return; }
    var name = $('comboName').value.trim();
    var msg = $('comboMsg');
    var editing = EDITING_ID;
    var path = editing ? ('/api/combos/' + editing) : '/api/combos';
    var method = editing ? 'PUT' : 'POST';
    msg.textContent = editing ? '保存中…' : '生成中…'; msg.className = 'msg';
    api(path, { method: method, body: JSON.stringify({ name: name, items: items }) }).then(function(d){
      var box = $('comboNewLinks');
      box.innerHTML = '';
      box.appendChild(el('div', 'links-title', '组合订阅「' + d.name + '」' + (editing ? '已更新' : '已生成') + '（' + d.nodeCount + ' 个节点）'));
      box.appendChild(linkRow('Base64', d.links.base64));
      box.appendChild(linkRow('Clash', d.links.clash));
      box.appendChild(linkRow('Provider', d.links.clashProvider));
      box.appendChild(linkRow('sing-box', d.links.singbox));
      resetComboEdit();
      msg.textContent = editing ? '已保存' : '已生成';
      msg.className = 'msg ok';
      syncCombo(d);
    }).catch(function(e){ msg.textContent = e.message; msg.className = 'msg err'; });
  }
  $('comboCreate').addEventListener('click', createCombo);
  $('comboCancel').addEventListener('click', function(){ resetComboEdit(); });

  function startEditCombo(c){
    EDITING_ID = c.id;
    DIRTY_COMBO = false;
    $('comboName').value = c.name || '';
    SEL = {};
    (c.items || []).forEach(function(it){
      if(!it || !it.sourceId || !it.uris || !it.uris.length) return;
      SEL[it.sourceId] = {};
      EXPANDED_GROUPS[it.sourceId] = true;
      it.uris.forEach(function(u){ SEL[it.sourceId][u] = true; });
    });
    $('comboFormTitle').textContent = '编辑组合订阅';
    $('comboCreate').textContent = '保存修改';
    $('comboCancel').classList.remove('hidden');
    $('comboMsg').textContent = ''; $('comboMsg').className = 'msg';
    setTab('combos', true);
    prefetchNeededForPicker();
    renderPicker();
    if($('comboName') && $('comboName').scrollIntoView) $('comboName').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function resetComboEdit(){
    EDITING_ID = null;
    DIRTY_COMBO = false;
    SEL = {};
    $('comboName').value = '';
    $('comboFormTitle').textContent = '新建组合订阅';
    $('comboCreate').textContent = '生成组合订阅';
    $('comboCancel').classList.add('hidden');
    renderPicker();
  }

  function loadCombos(){
    api('/api/combos').then(function(list){
      COMBOS = list || [];
      $('comboCount').textContent = COMBOS.length;
      renderCombos();
    }).catch(function(e){
      var box = $('comboList'); box.innerHTML = '';
      box.appendChild(el('p', 'muted', e.message));
    });
  }

  function syncCombo(d){
    var i = -1;
    for(var k = 0; k < COMBOS.length; k++){ if(COMBOS[k].id === d.id){ i = k; break; } }
    if(i >= 0) COMBOS[i] = d; else COMBOS.unshift(d);
    $('comboCount').textContent = COMBOS.length;
    renderCombos();
  }

  function renderCombos(){
    var box = $('comboList');
    box.innerHTML = '';
    if(!COMBOS.length){ box.appendChild(el('p', 'muted', '暂无组合订阅')); return; }
    COMBOS.forEach(function(c){
      var card = el('div', 'sub');
      var head = el('div', 'sub-head');
      head.appendChild(el('strong', null, c.name));
      head.appendChild(el('span', 'muted', c.nodeCount + ' 个节点 · ' + new Date(c.createdAt).toLocaleString('zh-CN')));
      var edit = el('button', 'sm', '编辑');
      edit.addEventListener('click', function(){ startEditCombo(c); });
      head.appendChild(edit);
      var del = el('button', 'sm danger', '删除');
      del.addEventListener('click', function(){ if(confirm('删除组合订阅「' + c.name + '」？链接会立即失效')) removeCombo(c.id); });
      head.appendChild(del);
      card.appendChild(head);
      card.appendChild(linkRow('Base64', c.links.base64));
      card.appendChild(linkRow('Clash', c.links.clash));
      card.appendChild(linkRow('Provider', c.links.clashProvider));
      card.appendChild(linkRow('sing-box', c.links.singbox));
      box.appendChild(card);
    });
  }
  function removeCombo(id){
    api('/api/combos/' + id, { method: 'DELETE' }).then(function(){
      if(EDITING_ID === id) resetComboEdit();
      COMBOS = COMBOS.filter(function(c){ return c.id !== id; });
      $('comboCount').textContent = COMBOS.length;
      renderCombos();
    }).catch(function(e){ alert(e.message); });
  }

  /* ----------------------------- 修改密码弹窗 ----------------------------- */

  $('passBtn').addEventListener('click', function(){
    $('passUser').value = CURRENT_USER || 'admin';
    $('oldPass').value = '';
    $('newPass').value = '';
    $('newPass2').value = '';
    $('passMsg').textContent = '';
    $('passModal').classList.remove('hidden');
  });
  $('passClose').addEventListener('click', function(){ $('passModal').classList.add('hidden'); });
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
      $('who').textContent = '已登录：' + CURRENT_USER;
      msg.textContent = '修改成功'; msg.className = 'msg ok';
      setTimeout(function(){ $('passModal').classList.add('hidden'); }, 800);
    }).catch(function(err){
      msg.textContent = err.message; msg.className = 'msg err';
    });
  });

  /* ----------------------------- 备份/恢复弹窗 ----------------------------- */

  $('backupBtn').addEventListener('click', function(){
    $('backupMsg').textContent = '';
    $('importFile').value = '';
    $('backupModal').classList.remove('hidden');
  });
  $('backupClose').addEventListener('click', function(){ $('backupModal').classList.add('hidden'); });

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
    if(mode === 'replace' && !confirm('全量替换将清空当前所有订阅和组合订阅，确认继续？')) return;
    msg.textContent = '导入中…'; msg.className = 'msg';
    file.text().then(function(txt){
      var parsed = JSON.parse(txt);
      return api('/api/backup', { method: 'POST', body: JSON.stringify({ mode: mode, data: parsed }) });
    }).then(function(res){
      SOURCE_NODES = {};
      SEL = {};
      loadSources();
      loadCombos();
      msg.textContent = '导入成功：' + res.sourcesCount + ' 个订阅，' + res.combosCount + ' 个组合';
      msg.className = 'msg ok';
    }).catch(function(e){
      msg.textContent = (e && e.message) || '导入失败';
      msg.className = 'msg err';
    });
  });

  function linkRow(label, url){
    var row = el('div', 'link-row');
    row.appendChild(el('span', 'link-label', label));
    var input = document.createElement('input');
    input.className = 'link-input';
    input.value = url;
    input.readOnly = true;
    row.appendChild(input);
    var btn = el('button', 'copy', '复制');
    btn.addEventListener('click', function(){ copyText(url, btn); });
    row.appendChild(btn);
    return row;
  }
  function copyText(text, btn){
    function done(){ flash(btn, '已复制'); }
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
