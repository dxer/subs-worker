import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index";
import { parseContent, b64encode } from "../src/parse";
import { buildClash, buildClashProvider, buildSingbox, buildBase64 } from "../src/generate";
import { validateRemoteUrl, HttpError } from "../src/security";
import { resetSchemaCacheForTests } from "../src/db";
import type { Env } from "../src/types";
import { SqliteD1 } from "./d1-shim";

let nextTestIp = 1;
function makeEnv(extra: Partial<Env> = {}): Env & { rawDb: SqliteD1; ip: string } {
  resetSchemaCacheForTests();
  const db = new SqliteD1();
  const ip = `198.51.100.${(nextTestIp++ % 250) + 1}`;
  return {
    SUBS: db as unknown as D1Database,
    rawDb: db,
    ip,
    ...extra,
  };
}

async function req(
  env: Env & { ip?: string },
  path: string,
  init: RequestInit & { cookie?: string; token?: string } = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  headers.set("cf-connecting-ip", headers.get("cf-connecting-ip") || env.ip || "198.51.100.10");
  const request = new Request(`https://subs.example.com${path}`, { ...init, headers });
  return worker.fetch(request, env);
}

const SAMPLE_URIS = [
  "vmess://" +
    b64encode(
      JSON.stringify({
        v: "2",
        ps: "VMess-WS",
        add: "vmess.example.com",
        port: "443",
        id: "11111111-1111-1111-1111-111111111111",
        aid: "0",
        net: "ws",
        host: "vmess.example.com",
        path: "/ws",
        tls: "tls",
      })
    ),
  "vless://22222222-2222-2222-2222-222222222222@vless.example.com:443?security=reality&sni=www.apple.com&fp=chrome&pbk=pubkey123&sid=abcd&type=tcp#VLESS-REALITY",
  "trojan://trojanpass@trojan.example.com:443?sni=trojan.example.com#Trojan-TLS",
  "ss://" + b64encode("aes-256-gcm:sspass") + "@ss.example.com:8388#SS-Node",
  "hy2://hy2pass@hy2.example.com:443?sni=hy2.example.com&obfs=salamander&obfs-password=obfspw#Hy2-Node",
  "tuic://33333333-3333-3333-3333-333333333333:tuicpass@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr#TUIC-Node",
  "anytls://anytlspass@anytls.example.com:443?sni=anytls.example.com&fp=chrome#AnyTLS-Node",
];

test("parseContent and generators support all 7 protocols cleanly", () => {
  const raw = SAMPLE_URIS.join("\n");
  const { nodes, errors } = parseContent(b64encode(raw));
  assert.equal(errors.length, 0);
  assert.equal(nodes.length, 7);
  assert.deepEqual(
    nodes.map((n) => n.type),
    ["vmess", "vless", "trojan", "ss", "hysteria2", "tuic", "anytls"]
  );

  const clash = buildClash(nodes);
  assert.match(clash, /type: "hysteria2"/);
  assert.match(clash, /type: "tuic"/);
  assert.match(clash, /type: "anytls"/);
  // Mihomo 全部 7 种协议均支持 udp: true
  const udpMatches = clash.match(/udp: true/g) || [];
  assert.equal(udpMatches.length, 7);
  assert.match(clash, /\nsniffer:\n/);
  assert.match(clash, /\ndns:\n/);
  assert.match(clash, /respect-rules: true/);
  assert.match(clash, /proxy-server-nameserver:/);
  assert.match(clash, /direct-nameserver:/);
  assert.match(clash, /nameserver-policy:/);
  assert.ok(!clash.includes("\n  fallback:\n"));
  assert.match(clash, /rule-providers:/);
  assert.match(clash, /testingcf\.jsdelivr\.net\/gh\/MetaCubeX\/meta-rules-dat@meta\/geo\/geosite\/cn\.mrs/);
  assert.match(clash, /DST-PORT,853,REJECT/);
  assert.match(clash, /🚀 节点选择/);
  assert.match(clash, /♻️ 自动选择/);
  assert.match(clash, /🤖 AI服务/);
  assert.match(clash, /🎯 全球直连/);
  assert.match(clash, /🐟 漏网之鱼/);
  assert.match(clash, /IP-CIDR,192\.168\.0\.0\/16,🎯 全球直连,no-resolve/);
  assert.match(clash, /DOMAIN-SUFFIX,openai\.com,🤖 AI服务/);
  assert.match(clash, /RULE-SET,cn_domain,🎯 全球直连/);
  assert.match(clash, /GEOIP,CN,🎯 全球直连,no-resolve/);
  assert.match(clash, /MATCH,🐟 漏网之鱼/);

  const clashLite = buildClash(nodes, { rules: "lite" });
  assert.ok(!clashLite.includes("rule-providers:"));
  assert.match(clashLite, /DOMAIN-SUFFIX,cn,🎯 全球直连/);
  assert.match(clashLite, /GEOIP,CN,🎯 全球直连,no-resolve/);

  const clashGhfast = buildClash(nodes, { mirror: "ghfast" });
  assert.match(clashGhfast, /ghfast\.top\/https:\/\/raw\.githubusercontent\.com\/MetaCubeX\/meta-rules-dat\/meta\/geo\/geosite\/cn\.mrs/);

  const provider = buildClashProvider(nodes);
  assert.ok(provider.startsWith("proxies:\n"));
  assert.ok(!provider.includes("mixed-port:"));
  assert.ok(!provider.includes("proxy-groups:"));
  assert.ok(!provider.includes("rules:"));

  const sb = JSON.parse(buildSingbox(nodes));
  assert.equal(sb.outbounds.length, 11); // 7 proxies + auto + proxy + ai + direct
  assert.equal(sb.outbounds[4].type, "hysteria2");
  assert.equal(sb.outbounds[5].type, "tuic");
  assert.equal(sb.outbounds[6].type, "anytls");
  assert.equal(sb.outbounds[6].idle_session_check_interval, "30s");
  assert.equal(sb.dns.servers[0].type, "local");
  assert.equal(sb.dns.servers[2].type, "https");
  assert.equal(sb.dns.servers[3].type, "fakeip");
  assert.equal(sb.dns.strategy, "ipv4_only");
  assert.equal(sb.dns.final, "dns_proxy");
  // 内网域名必须走 dns_local，而不是 223.5.5.5
  assert.equal(sb.dns.rules[0].server, "dns_local");
  assert.deepEqual(sb.dns.rules[0].domain_suffix, ["local", "lan", "localhost"]);
  assert.equal(sb.route.default_domain_resolver, "dns_direct");
  assert.equal(sb.route.rules[0].action, "sniff");
  assert.equal(sb.route.rules[1].action, "hijack-dns");
  assert.equal(sb.route.rules[2].port, 53);
  assert.equal(sb.route.rules[3].port, 853);
  assert.equal(sb.route.rules[3].action, "reject");
  assert.ok(sb.route.rules.some((r: any) => r.ip_is_private === true));
  assert.equal(sb.route.rule_set.length, 6);
  assert.ok(sb.route.rule_set.every((rs: any) => rs.download_detour === "direct"));
  assert.ok(sb.route.rule_set.some((rs: any) => rs.url.includes("testingcf.jsdelivr.net")));
  assert.equal(sb.inbounds.length, 2);
  assert.equal(sb.inbounds[0].type, "tun");
  assert.deepEqual(sb.inbounds[0].address, ["172.19.0.1/30", "fdfe:dcba:9876::1/126"]);

  const sbNoTun = JSON.parse(buildSingbox(nodes, { tun: false, rules: "lite" }));
  assert.equal(sbNoTun.inbounds.length, 1);
  assert.equal(sbNoTun.inbounds[0].type, "mixed");
  assert.equal(sbNoTun.route.rule_set, undefined);
  assert.ok(!sbNoTun.dns.servers.some((s: any) => s.type === "fakeip"));

  const sbGhfast = JSON.parse(buildSingbox(nodes, { mirror: "ghfast" }));
  assert.ok(sbGhfast.route.rule_set.every((rs: any) => rs.url.startsWith("https://ghfast.top/")));

  // 验证 httpupgrade 与 hy2 带宽单位归一化
  const extra = parseContent(
    [
      "vless://22222222-2222-2222-2222-222222222222@hu.example.com:443?type=httpupgrade&security=tls&path=%2Fhu&host=hu.example.com#VLESS-HU",
      "hy2://pw@hy.example.com:443?up=100&down=1%20Gbps#Hy2-BW",
    ].join("\n")
  );
  const extraClash = buildClash(extra.nodes);
  assert.match(extraClash, /v2ray-http-upgrade: true/);
  assert.match(extraClash, /up: "100 Mbps"/);
  const extraSb = JSON.parse(buildSingbox(extra.nodes));
  assert.equal(extraSb.outbounds[0].transport.type, "httpupgrade");
  assert.equal(extraSb.outbounds[1].up_mbps, 100);
  assert.equal(extraSb.outbounds[1].down_mbps, 1000);

  const b64 = buildBase64(nodes);
  const reparsed = parseContent(b64);
  assert.equal(reparsed.nodes.length, 7);
});

test("SSRF validation blocks private, metadata, and IPv4-mapped IPv6 hosts", () => {
  for (const bad of [
    "http://127.0.0.1/sub",
    "http://localhost:8787/sub",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1/sub",
    "http://[::1]/sub",
    "http://[::ffff:127.0.0.1]/sub",
    "http://[::ffff:7f00:1]/sub",
    "file:///etc/passwd",
  ]) {
    assert.throws(() => validateRemoteUrl(bad), HttpError);
  }
  const ok = validateRemoteUrl("https://sub.example.com/feed");
  assert.equal(ok.hostname, "sub.example.com");
});

test("Strict CSP and static UI routes work without unsafe-inline", async () => {
  const env = makeEnv();
  const htmlRes = await req(env, "/");
  assert.equal(htmlRes.status, 200);
  const csp = htmlRes.headers.get("content-security-policy") || "";
  assert.ok(!csp.includes("unsafe-inline"), `CSP should not allow unsafe-inline: ${csp}`);
  const html = await htmlRes.text();
  assert.ok(!/<script>[^<]+<\/script>/.test(html), "No inline script body");
  assert.ok(!/style="/.test(html), "No inline style attributes");

  const cssRes = await req(env, "/app.css");
  assert.equal(cssRes.status, 200);
  assert.match(cssRes.headers.get("content-type") || "", /text\/css/);

  const jsRes = await req(env, "/app.js");
  assert.equal(jsRes.status, 200);
  assert.match(jsRes.headers.get("content-type") || "", /javascript/);
});

test("Auth lifecycle: setup token, login rate-limit, bearer session, password change, logout", async () => {
  const env = makeEnv({ SETUP_TOKEN: "init-secret" });

  let res = await req(env, "/api/session");
  let data = (await res.json()) as any;
  assert.equal(data.needsSetup, true);
  assert.equal(data.requiresSetupToken, true);

  // 错误的 setupToken 被拒绝
  res = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123", setupToken: "wrong" }),
  });
  assert.equal(res.status, 403);

  // 正确初始化
  res = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123", setupToken: "init-secret" }),
  });
  assert.equal(res.status, 200);
  const setupJson = (await res.json()) as any;
  const token1 = setupJson.token as string;
  assert.ok(token1 && token1.length === 64);

  // 重复初始化返回 409
  res = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123", setupToken: "init-secret" }),
  });
  assert.equal(res.status, 409);

  // 拿密码当 Bearer 不再允许（必须用会话 token）
  res = await req(env, "/api/sources", { token: "password123" });
  assert.equal(res.status, 401);

  // 用会话 token 正常访问
  res = await req(env, "/api/sources", { token: token1 });
  assert.equal(res.status, 200);

  // 修改密码后旧会话失效，新会话生效
  res = await req(env, "/api/password", {
    method: "POST",
    token: token1,
    body: JSON.stringify({ oldPassword: "password123", newPassword: "newpassword456" }),
  });
  assert.equal(res.status, 200);
  const passJson = (await res.json()) as any;
  const token2 = passJson.token as string;
  assert.notEqual(token1, token2);

  res = await req(env, "/api/sources", { token: token1 });
  assert.equal(res.status, 401);

  res = await req(env, "/api/sources", { token: token2 });
  assert.equal(res.status, 200);

  // 登出销毁 token2
  res = await req(env, "/api/logout", { method: "POST", token: token2 });
  assert.equal(res.status, 200);
  res = await req(env, "/api/sources", { token: token2 });
  assert.equal(res.status, 401);

  // 连续错误登录触发 D1 限流 (10 次后第 11 次返回 429)
  for (let i = 0; i < 10; i++) {
    const r = await req(env, "/api/login", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.55" },
      body: JSON.stringify({ username: "admin", password: "badpassword" }),
    });
    assert.equal(r.status, 401);
  }
  const blocked = await req(env, "/api/login", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.55" },
    body: JSON.stringify({ username: "admin", password: "newpassword456" }),
  });
  assert.equal(blocked.status, 429);
});

test("Sources, Combos, ETag, empty index stability, and Backup export/import", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  assert.equal(setupRes.status, 200);
  const { token } = (await setupRes.json()) as { token: string };

  // 创建本地订阅
  let res = await req(env, "/api/sources", {
    method: "POST",
    token,
    body: JSON.stringify({ name: "S1", type: "local", text: SAMPLE_URIS.slice(0, 3).join("\n") }),
  });
  assert.equal(res.status, 200);
  const s1 = (await res.json()) as any;
  assert.equal(s1.nodeCount, 3);
  assert.equal(s1.nodes.length, 3);

  // GET /api/sources 返回摘要（不含 nodes），详情按需获取
  res = await req(env, "/api/sources", { token });
  const list = (await res.json()) as any[];
  assert.equal(list.length, 1);
  assert.equal(list[0].nodes, undefined);

  res = await req(env, `/api/sources/${s1.id}`, { token });
  const detail = (await res.json()) as any;
  assert.equal(detail.nodes.length, 3);

  // 创建组合订阅（选 2 个节点）
  res = await req(env, "/api/combos", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "C1",
      items: [{ sourceId: s1.id, uris: [SAMPLE_URIS[0], SAMPLE_URIS[2]] }],
    }),
  });
  assert.equal(res.status, 200);
  const c1 = (await res.json()) as any;
  assert.equal(c1.nodeCount, 2);
  assert.match(c1.links.clashProvider, /\?target=clash-provider$/);

  // 访问 Clash Provider 订阅（仅含 proxies）
  const provRes = await req(env, `/sub/${c1.id}?target=clash-provider`);
  assert.equal(provRes.status, 200);
  const provText = await provRes.text();
  assert.ok(provText.startsWith("proxies:\n"));
  assert.ok(!provText.includes("proxy-groups:"));

  // 访问组合订阅 + 验证 ETag 304
  res = await req(env, `/sub/${c1.id}?target=clash`);
  assert.equal(res.status, 200);
  const etag = res.headers.get("etag");
  assert.ok(etag);
  const res304 = await req(env, `/sub/${c1.id}?target=clash`, {
    headers: { "if-none-match": etag },
  });
  assert.equal(res304.status, 304);

  // 修改订阅只保留 1 个节点，受影响组合的 nodeCount 自动同步
  res = await req(env, `/api/sources/${s1.id}`, {
    method: "PUT",
    token,
    body: JSON.stringify({ name: "S1-edited", type: "local", text: SAMPLE_URIS[0] }),
  });
  assert.equal(res.status, 200);

  res = await req(env, "/api/combos", { token });
  const combosAfter = (await res.json()) as any[];
  assert.equal(combosAfter[0].nodeCount, 1);

  // 导出备份
  res = await req(env, "/api/backup", { token });
  assert.equal(res.status, 200);
  const backup = (await res.json()) as any;
  assert.equal(backup.sources.length, 1);
  assert.equal(backup.combos.length, 1);

  // 删除全部订阅后列表保持为空（无需索引重建）
  await req(env, `/api/sources/${s1.id}`, { method: "DELETE", token });
  res = await req(env, "/api/sources", { token });
  assert.deepEqual(await res.json(), []);

  // 导入备份全量恢复
  res = await req(env, "/api/backup", {
    method: "POST",
    token,
    body: JSON.stringify({ mode: "replace", data: backup }),
  });
  assert.equal(res.status, 200);
  res = await req(env, "/api/sources", { token });
  assert.equal(((await res.json()) as any[]).length, 1);
});

test("500 internal error masking, /api/parse preview, and redirect SSRF protection", async () => {
  const brokenDb = {
    prepare() {
      throw new Error("secret internal d1 stack info");
    },
    batch() {
      throw new Error("secret internal d1 stack info");
    },
  } as unknown as D1Database;
  const errRes = await worker.fetch(new Request("https://subs.example.com/api/session"), {
    SUBS: brokenDb,
  });
  assert.equal(errRes.status, 500);
  const errJson = (await errRes.json()) as { error: string };
  assert.equal(errJson.error, "服务器内部错误");

  // 正常环境测试 /api/parse 与 302 重定向到内网拦截
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  assert.equal(setupRes.status, 200);
  const { token } = (await setupRes.json()) as { token: string };

  const parseRes = await req(env, "/api/parse", {
    method: "POST",
    token,
    body: JSON.stringify({ text: SAMPLE_URIS.slice(0, 2).join("\n") }),
  });
  assert.equal(parseRes.status, 200);
  const parsed = (await parseRes.json()) as { nodes: unknown[]; errors: unknown[] };
  assert.equal(parsed.nodes.length, 2);

  // 模拟远端返回 302 -> http://127.0.0.1/internal
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(null, { status: 302, headers: { location: "http://127.0.0.1/internal" } })) as typeof fetch;
  try {
    const ssrfRes = await req(env, "/api/sources", {
      method: "POST",
      token,
      body: JSON.stringify({ name: "Bad", type: "online", url: "https://public.example.com/sub" }),
    });
    assert.equal(ssrfRes.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Clash YAML input parsing supports block and flow syntax across protocols", () => {
  const clashYaml = `
port: 7890
proxies:
  - name: HK-VLESS
    type: vless
    server: hk.example.com
    port: 443
    uuid: 22222222-2222-2222-2222-222222222222
    tls: true
    servername: www.apple.com
    client-fingerprint: chrome
    reality-opts:
      public-key: pub123
      short-id: abcd
  - { name: "JP-Hy2", type: hysteria2, server: jp.example.com, port: 443, password: pw1, obfs: salamander, obfs-password: obf, sni: jp.example.com }
  - name: SG-VMess
    type: vmess
    server: sg.example.com
    port: 443
    uuid: 11111111-1111-1111-1111-111111111111
    alterId: 0
    cipher: auto
    tls: true
    network: ws
    ws-opts:
      path: /ws
      headers:
        Host: sg.example.com
proxy-groups:
  - name: PROXY
    type: select
`;
  const { nodes, errors } = parseContent(clashYaml);
  assert.equal(errors.length, 0);
  assert.equal(nodes.length, 3);
  assert.deepEqual(
    nodes.map((n) => [n.type, n.name]),
    [
      ["vless", "HK-VLESS"],
      ["hysteria2", "JP-Hy2"],
      ["vmess", "SG-VMess"],
    ]
  );
  assert.equal(nodes[0].realityPublicKey, "pub123");
  assert.equal(nodes[1].obfsPassword, "obf");
  assert.equal(nodes[2].wsPath, "/ws");
  assert.equal(nodes[2].wsHost, "sg.example.com");

  // 合成的 URI 可以被重新解析且还原一致
  const reparsed = parseContent(buildBase64(nodes));
  assert.equal(reparsed.nodes.length, 3);
});

test("Combo dynamic rules, endpoint dedupe, toggle, and rotate link", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  assert.equal(setupRes.status, 200);
  const { token } = (await setupRes.json()) as { token: string };

  // 创建包含重复 endpoint 及多个地区节点的订阅源
  const sRes = await req(env, "/api/sources", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "Mix",
      type: "local",
      text: [
        "trojan://p1@hk.example.com:443#香港-01",
        "trojan://p2@hk.example.com:443#香港-01-备用",
        "hy2://p3@jp.example.com:443#日本-Hy2",
        "vless://44444444-4444-4444-4444-444444444444@us.example.com:443?security=tls#美国-过期提示",
      ].join("\n"),
    }),
  });
  assert.equal(sRes.status, 200);
  const src = (await sRes.json()) as any;

  // 创建纯规则组合：匹配 香港|日本，排除 过期，并开启按协议+地址+端口去重
  const cRes = await req(env, "/api/combos", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "RuleCombo",
      items: [],
      dedupe: true,
      rules: [{ sourceId: src.id, include: "香港|日本", exclude: "过期" }],
    }),
  });
  assert.equal(cRes.status, 200);
  const combo = (await cRes.json()) as any;
  // 香港-01 与 香港-01-备用 同为 trojan|hk.example.com|443，去重后共 2 个节点
  assert.equal(combo.nodeCount, 2);

  // 暂停组合订阅 -> /sub/:id 返回 404
  const togOff = await req(env, `/api/combos/${combo.id}/toggle`, {
    method: "POST",
    token,
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(togOff.status, 200);
  assert.equal(((await togOff.json()) as any).enabled, false);
  assert.equal((await req(env, `/sub/${combo.id}?target=base64`)).status, 404);

  // 重新启用 -> /sub/:id 恢复 200
  const togOn = await req(env, `/api/combos/${combo.id}/toggle`, {
    method: "POST",
    token,
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(togOn.status, 200);
  assert.equal((await req(env, `/sub/${combo.id}?target=base64`)).status, 200);

  // 重置链接 -> 旧 ID 404，新 ID 200
  const rotRes = await req(env, `/api/combos/${combo.id}/rotate`, { method: "POST", token });
  assert.equal(rotRes.status, 200);
  const rotated = (await rotRes.json()) as any;
  assert.notEqual(rotated.id, combo.id);
  assert.equal((await req(env, `/sub/${combo.id}?target=base64`)).status, 404);
  assert.equal((await req(env, `/sub/${rotated.id}?target=base64`)).status, 200);
});

test("QR SVG generator produces valid matrix with finder patterns and /app.js compiles", async () => {
  const env = makeEnv();
  const jsRes = await req(env, "/app.js");
  assert.equal(jsRes.status, 200);
  const jsText = await jsRes.text();
  // 校验生成的 /app.js 语法合法
  assert.doesNotThrow(() => new Function(jsText));

  // 运行 QR 生成器校验关键定位符矩阵
  const { QR_JS } = await import("../src/ui/qr");
  const getQr = new Function(`${QR_JS}; return QR;`);
  const qr = getQr() as { encodeBytes: (s: string) => number[][]; toSvg: (s: string, px?: number) => string };
  const mat = qr.encodeBytes("https://subs.example.com/sub/0123456789abcdef01234567?target=clash-provider");
  const n = mat.length;
  assert.ok(n >= 21);
  // 左上角 7x7 定位符外框全为 1，中心 3x3 为 1
  for (let i = 0; i < 7; i++) {
    assert.equal(mat[0][i], 1);
    assert.equal(mat[6][i], 1);
    assert.equal(mat[i][0], 1);
    assert.equal(mat[i][6], 1);
  }
  assert.equal(mat[1][1], 0);
  assert.equal(mat[3][3], 1);
  // 右上角与左下角定位符角点
  assert.equal(mat[0][n - 1], 1);
  assert.equal(mat[n - 1][0], 1);

  const svg = qr.toSvg("https://subs.example.com/sub/abc", 200);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
});

test("D1 atomic setup: concurrent initialization lets only one user win", async () => {
  const env = makeEnv();
  const [a, b] = await Promise.all([
    req(env, "/api/setup", {
      method: "POST",
      body: JSON.stringify({ username: "alice", password: "password123" }),
    }),
    req(env, "/api/setup", {
      method: "POST",
      body: JSON.stringify({ username: "bob", password: "password456" }),
    }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const winner = a.status === 200 ? "alice" : "bob";
  const loser = winner === "alice" ? "bob" : "alice";
  const loserPass = loser === "alice" ? "password123" : "password456";

  const session = await req(env, "/api/session");
  const sessionJson = (await session.json()) as any;
  assert.equal(sessionJson.needsSetup, false);
  assert.equal(sessionJson.user, null);

  const loginLoser = await req(env, "/api/login", {
    method: "POST",
    body: JSON.stringify({ username: loser, password: loserPass }),
  });
  assert.equal(loginLoser.status, 401);

  const winnerPass = winner === "alice" ? "password123" : "password456";
  const loginWinner = await req(env, "/api/login", {
    method: "POST",
    body: JSON.stringify({ username: winner, password: winnerPass }),
  });
  assert.equal(loginWinner.status, 200);
});

test("D1 sessions: logout revokes only that token; password change revokes all sessions", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const token1 = ((await setupRes.json()) as any).token as string;

  const loginRes = await req(env, "/api/login", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  assert.equal(loginRes.status, 200);
  const token2 = ((await loginRes.json()) as any).token as string;
  assert.notEqual(token1, token2);

  assert.equal((await req(env, "/api/sources", { token: token1 })).status, 200);
  assert.equal((await req(env, "/api/sources", { token: token2 })).status, 200);

  // 登出 token1 只吊销它自己
  const logout = await req(env, "/api/logout", { method: "POST", token: token1 });
  assert.equal(logout.status, 200);
  assert.equal((await req(env, "/api/sources", { token: token1 })).status, 401);
  assert.equal((await req(env, "/api/sources", { token: token2 })).status, 200);

  // 改密吊销该用户全部会话（包括 token2）
  const passed = await req(env, "/api/password", {
    method: "POST",
    token: token2,
    body: JSON.stringify({ oldPassword: "password123", newPassword: "newpassword789" }),
  });
  assert.equal(passed.status, 200);
  const token3 = ((await passed.json()) as any).token as string;
  assert.equal((await req(env, "/api/sources", { token: token2 })).status, 401);
  assert.equal((await req(env, "/api/sources", { token: token3 })).status, 200);
});

test("Login rate limit is consumed atomically and cleared on successful login", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  assert.equal(setupRes.status, 200);

  const ipHeaders = { "cf-connecting-ip": "203.0.113.88" };
  const attempt = (password: string) =>
    req(env, "/api/login", {
      method: "POST",
      headers: ipHeaders,
      body: JSON.stringify({ username: "admin", password }),
    });

  for (let i = 0; i < 9; i++) {
    assert.equal((await attempt("wrong-password")).status, 401);
  }
  // 第 10 次尝试仍是有效额度；成功后清空计数
  assert.equal((await attempt("password123")).status, 200);

  // 成功后重新拥有完整 10 次配额（若未清空，这里第 1 次就会 429）
  for (let i = 0; i < 10; i++) {
    assert.equal((await attempt("wrong-password")).status, 401);
  }
  assert.equal((await attempt("password123")).status, 429);
});

function encodeTlsVarint(n: number): number[] {
  if (n < 64) return [n];
  if (n < 16384) return [0x40 | ((n >> 8) & 0x3f), n & 0xff];
  throw new Error("test varint too large");
}

function encodeTlv(tag: number, value: Uint8Array): number[] {
  return [...encodeTlsVarint(tag), ...encodeTlsVarint(value.length), ...value];
}

function encodeBytesBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

test("TrustTunnel (URI + tt:// TLV deep link) and Snell (v4/v6) parse and generate cleanly", async () => {
  const enc = new TextEncoder();
  const fakeCert = new Uint8Array(80).fill(0x30); // >64 bytes to exercise 2-byte TLS varint
  const tlv = new Uint8Array([
    ...encodeTlv(0x01, enc.encode("tt-tlv.example.com")),
    ...encodeTlv(0x02, enc.encode("203.0.113.10:8443")),
    ...encodeTlv(0x03, enc.encode("sni.example.com")),
    ...encodeTlv(0x04, new Uint8Array([0x01])),
    ...encodeTlv(0x05, enc.encode("tlvuser")),
    ...encodeTlv(0x06, enc.encode("tlvpass")),
    ...encodeTlv(0x07, new Uint8Array([0x01])),
    ...encodeTlv(0x08, fakeCert),
    ...encodeTlv(0x09, new Uint8Array([0x02])), // http3 -> quic
    ...encodeTlv(0x0c, enc.encode("TT-TLV-Node")),
  ]);
  const deepLink = `tt://?${encodeBytesBase64Url(tlv)}`;

  const raw = [
    "trusttunnel://alice:s3cr3t@tt.example.com:443?sni=cdn.example.com&alpn=h2,h3&fp=chrome&quic=1&congestion_control=bbr&bbr_profile=aggressive&max_connections=4&min_streams=2&max_streams=8&insecure=1#TT-URI",
    deepLink,
    "snell://psk-v4-secret@snell4.example.com:8443?version=4&reuse=1&obfs=http&obfs-host=bing.com#Snell-v4",
    "snell://psk-v6-secret-1234@snell6.example.com:9443?version=6&mode=default#Snell-v6",
  ].join("\n");

  const { nodes, errors } = parseContent(raw);
  assert.equal(errors.length, 0);
  assert.equal(nodes.length, 4);
  assert.deepEqual(
    nodes.map((n) => n.type),
    ["trusttunnel", "trusttunnel", "snell", "snell"]
  );

  // Check TLV deep link fields
  const tlvNode = nodes[1];
  assert.equal(tlvNode.server, "tt-tlv.example.com");
  assert.equal(tlvNode.port, 8443);
  assert.equal(tlvNode.sni, "sni.example.com");
  assert.equal(tlvNode.username, "tlvuser");
  assert.equal(tlvNode.password, "tlvpass");
  assert.equal(tlvNode.allowInsecure, true);
  assert.equal(tlvNode.quic, true);
  assert.equal(tlvNode.name, "TT-TLV-Node");

  // Clash output
  const clash = buildClash(nodes);
  assert.match(clash, /type: "trusttunnel"/);
  assert.match(clash, /username: "alice"/);
  assert.match(clash, /bbr-profile: "aggressive"/);
  assert.match(clash, /max-connections: 4/);
  assert.match(clash, /quic: true/);
  assert.match(clash, /type: "snell"/);
  assert.match(clash, /psk: "psk-v4-secret"/);
  assert.match(clash, /version: 4/);
  assert.match(clash, /reuse: true/);
  assert.match(clash, /mode: "http"/);
  assert.match(clash, /host: "bing\.com"/);

  // sing-box output
  const sb = JSON.parse(buildSingbox(nodes));
  const ttOut = sb.outbounds.find((o: any) => o.tag === "TT-URI");
  assert.equal(ttOut.type, "trusttunnel");
  assert.equal(ttOut.username, "alice");
  assert.equal(ttOut.password, "s3cr3t");
  assert.equal(ttOut.tls.enabled, true);
  assert.equal(ttOut.tls.insecure, true);

  const sn4 = sb.outbounds.find((o: any) => o.tag === "Snell-v4");
  assert.equal(sn4.type, "snell");
  assert.equal(sn4.version, 4);
  assert.equal(sn4.psk, "psk-v4-secret");
  assert.equal(sn4.reuse, true);
  assert.equal(sn4.obfs_mode, "http");
  assert.equal(sn4.obfs_host, "bing.com");
  assert.equal(sn4.tls, undefined);

  const sn6 = sb.outbounds.find((o: any) => o.tag === "Snell-v6");
  assert.equal(sn6.type, "snell");
  assert.equal(sn6.version, 6);
  assert.equal(sn6.mode, "default");

  // Clash YAML round-trip for TrustTunnel & Snell
  const clashYaml = `proxies:
  - name: TT-YAML
    type: trusttunnel
    server: tt-y.example.com
    port: 443
    username: bob
    password: pw
    sni: tt-y.example.com
    quic: true
  - name: Snell-YAML
    type: snell
    server: sn-y.example.com
    port: 6160
    psk: mypsk
    version: 4
    reuse: true
    obfs-opts:
      mode: shadow-tls
      host: cloudflare.com
      password: stpw
      version: 3
`;
  const parsedYaml = parseContent(clashYaml);
  assert.equal(parsedYaml.errors.length, 0);
  assert.equal(parsedYaml.nodes.length, 2);
  assert.equal(parsedYaml.nodes[0].type, "trusttunnel");
  assert.equal(parsedYaml.nodes[0].quic, true);
  assert.equal(parsedYaml.nodes[1].type, "snell");
  assert.equal(parsedYaml.nodes[1].snellObfsMode, "shadow-tls");
  assert.equal(parsedYaml.nodes[1].snellObfsVersion, 3);
  const reClash = buildClash(parsedYaml.nodes);
  assert.match(reClash, /mode: "shadow-tls"/);
  assert.match(reClash, /password: "stpw"/);

  // Dynamic rules allow filtering trusttunnel & snell via API
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const token = ((await setupRes.json()) as any).token as string;
  const srcRes = await req(env, "/api/sources", {
    method: "POST",
    token,
    body: JSON.stringify({ name: "Mix", type: "local", text: raw }),
  });
  assert.equal(srcRes.status, 200);
  const comboRes = await req(env, "/api/combos", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "TT+Snell",
      items: [],
      rules: [{ sourceId: "*", types: ["trusttunnel", "snell"] }],
    }),
  });
  assert.equal(comboRes.status, 200);
  assert.equal(((await comboRes.json()) as any).nodeCount, 4);
});

test("xhttp, Hysteria2 port hopping, WS early data, SS shadow-tls, and TUIC disable_sni work", () => {
  const extraJson = encodeURIComponent(JSON.stringify({ "x-padding-bytes": "100-500" }));
  const raw = [
    `vless://11111111-1111-1111-1111-111111111111@xh.example.com:443?security=tls&type=xhttp&path=/xh&host=cdn.example.com&mode=packet-up&extra=${extraJson}#VLESS-XHTTP`,
    "vless://22222222-2222-2222-2222-222222222222@ws.example.com:443?security=tls&type=ws&host=ws.example.com&path=%2Fws%3Fed%3D2048#VLESS-WS-ED",
    "hy2://hy2pw@hy2a.example.com:20000-50000/?sni=hy2a.example.com&hop-interval=15-30#Hy2-AuthHop",
    "hy2://hy2pw@hy2b.example.com:443/?sni=hy2b.example.com&mport=30000-40000,443&hop-interval=30#Hy2-Mport",
    `ss://${b64encode("aes-256-gcm:sspw")}@ss.example.com:443?plugin=${encodeURIComponent("shadow-tls;host=cloudflare.com;password=stpw;version=3")}#SS-ShadowTLS`,
    "tuic://33333333-3333-3333-3333-333333333333:tpw@tuic.example.com:443?sni=tuic.example.com&disable_sni=1#TUIC-NoSNI",
  ].join("\n");

  const { nodes, errors } = parseContent(raw);
  assert.equal(errors.length, 0);
  assert.equal(nodes.length, 6);

  // Clash output
  const clash = buildClash(nodes);
  assert.match(clash, /network: "xhttp"/);
  assert.match(clash, /xhttp-opts:/);
  assert.match(clash, /mode: "packet-up"/);
  assert.match(clash, /x-padding-bytes: "100-500"/);
  assert.match(clash, /path: "\/ws"/);
  assert.match(clash, /max-early-data: 2048/);
  assert.match(clash, /early-data-header-name: "Sec-WebSocket-Protocol"/);
  assert.match(clash, /ports: "20000-50000"/);
  assert.match(clash, /hop-interval: "15-30"/);
  assert.match(clash, /ports: "30000-40000,443"/);
  assert.match(clash, /hop-interval: 30/);
  assert.match(clash, /plugin: "shadow-tls"/);
  assert.match(clash, /version: 3/);

  // sing-box output
  const sb = JSON.parse(buildSingbox(nodes));
  const xh = sb.outbounds.find((o: any) => o.tag === "VLESS-XHTTP");
  assert.equal(xh.transport.type, "xhttp");
  assert.equal(xh.transport.path, "/xh");
  assert.equal(xh.transport.mode, "packet-up");

  const ws = sb.outbounds.find((o: any) => o.tag === "VLESS-WS-ED");
  assert.equal(ws.transport.type, "ws");
  assert.equal(ws.transport.path, "/ws");
  assert.equal(ws.transport.max_early_data, 2048);
  assert.equal(ws.transport.early_data_header_name, "Sec-WebSocket-Protocol");

  const hy2a = sb.outbounds.find((o: any) => o.tag === "Hy2-AuthHop");
  assert.equal(hy2a.server_port, undefined);
  assert.deepEqual(hy2a.server_ports, ["20000:50000"]);
  assert.equal(hy2a.hop_interval, "15s");
  assert.equal(hy2a.hop_interval_max, undefined);

  const hy2b = sb.outbounds.find((o: any) => o.tag === "Hy2-Mport");
  assert.equal(hy2b.server_port, undefined);
  assert.deepEqual(hy2b.server_ports, ["30000:40000", "443:443"]);
  assert.equal(hy2b.hop_interval, "30s");
  assert.equal(hy2b.hop_interval_max, undefined);

  // Clash 保留 port 字段兼容严格解析器（如 Karing），同时输出 ports
  assert.match(clash, /name: "Hy2-AuthHop"[\s\S]*?port: 20000[\s\S]*?ports: "20000-50000"/);

  // obfs=none 与 Hex pinSHA256 不输出到 sing-box（避免 Karing / sing-box 拒绝识别）
  const karingEdge = parseContent([
    "hy2://pw@k1.example.com:443?sni=k1.example.com&obfs=none&pinSHA256=AA:BB:CC:DD#Hy2-HexPin",
    "hy2://pw@k2.example.com:443?sni=k2.example.com&pinSHA256=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=#Hy2-B64Pin",
  ].join("\n")).nodes;
  const kSb = JSON.parse(buildSingbox(karingEdge));
  const k1 = kSb.outbounds.find((o: any) => o.tag === "Hy2-HexPin");
  assert.equal(k1.obfs, undefined);
  assert.equal(k1.tls.certificate_public_key_sha256, undefined);
  assert.equal(k1.tls.utls, undefined);
  const k2 = kSb.outbounds.find((o: any) => o.tag === "Hy2-B64Pin");
  assert.deepEqual(k2.tls.certificate_public_key_sha256, ["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="]);

  const ss = sb.outbounds.find((o: any) => o.tag === "SS-ShadowTLS");
  assert.equal(ss.plugin, undefined); // sing-box 不支持内联 shadow-tls plugin 字段

  const tuic = sb.outbounds.find((o: any) => o.tag === "TUIC-NoSNI");
  assert.equal(tuic.tls.disable_sni, true);

  // Clash YAML input round-trip for xhttp, ws early data, hy2 ports, shadow-tls
  const yaml = `proxies:
  - name: Y-XHTTP
    type: vless
    server: xh.example.com
    port: 443
    uuid: 11111111-1111-1111-1111-111111111111
    tls: true
    network: xhttp
    xhttp-opts:
      path: /api
      host: xh.example.com
      mode: stream-up
      no-grpc-header: true
  - name: Y-HY2
    type: hysteria2
    server: hy.example.com
    ports: 20000-30000
    hop-interval: 20
    password: pw
  - name: Y-SS
    type: ss
    server: ss.example.com
    port: 443
    cipher: aes-256-gcm
    password: pw
    plugin: shadow-tls
    plugin-opts:
      host: www.apple.com
      password: stpw
      version: 3
`;
  const yamlParsed = parseContent(yaml);
  assert.equal(yamlParsed.errors.length, 0);
  assert.equal(yamlParsed.nodes.length, 3);
  assert.equal(yamlParsed.nodes[0].network, "xhttp");
  assert.equal(yamlParsed.nodes[0].xhttpMode, "stream-up");
  assert.equal(yamlParsed.nodes[0].xhttpNoGrpcHeader, true);
  assert.equal(yamlParsed.nodes[1].ports, "20000-30000");
  assert.equal(yamlParsed.nodes[1].hopInterval, "20");
  assert.equal(yamlParsed.nodes[2].plugin, "shadow-tls;host=www.apple.com;password=stpw;version=3");
});

test("Region groups, adblock, self mirror rules proxy, and allowlist work", async () => {
  const regionNodes = parseContent([
    "vless://11111111-1111-1111-1111-111111111111@hk.example.com:443?security=tls#HK-01",
    "vless://22222222-2222-2222-2222-222222222222@jp.example.com:443?security=tls#日本-Tokyo",
    "vless://33333333-3333-3333-3333-333333333333@us.example.com:443?security=tls#US-LA",
  ].join("\n")).nodes;

  const clash = buildClash(regionNodes, {
    groups: "region",
    adblock: true,
    mirror: "self",
    origin: "https://sub.mydomain.example",
  });
  assert.match(clash, /name: "🇭🇰 香港"/);
  assert.match(clash, /name: "🇯🇵 日本"/);
  assert.match(clash, /name: "🇺🇸 美国"/);
  assert.match(clash, /RULE-SET,ads_domain,REJECT/);
  assert.match(clash, /https:\/\/sub\.mydomain\.example\/rules\/meta\/geosite\/cn\.mrs/);
  assert.match(clash, /DOMAIN,sub\.mydomain\.example,🎯 全球直连/);
  // AI 策略组优先选非香港地区组
  const aiBlock = clash.slice(clash.indexOf('name: "🤖 AI服务"'), clash.indexOf('name: "🎯 全球直连"'));
  assert.ok(aiBlock.includes("🇯🇵 日本"));
  assert.ok(aiBlock.includes("🇺🇸 美国"));
  assert.ok(!aiBlock.includes("🇭🇰 香港"));

  const sb = JSON.parse(
    buildSingbox(regionNodes, {
      adblock: true,
      mirror: "self",
      origin: "https://sub.mydomain.example",
    })
  );
  assert.ok(sb.route.rule_set.some((rs: any) => rs.tag === "geosite-ads"));
  assert.ok(sb.route.rule_set.every((rs: any) => rs.url.startsWith("https://sub.mydomain.example/rules/sing/")));
  assert.ok(sb.route.rules.some((r: any) => r.rule_set === "geosite-ads" && r.action === "reject"));
  assert.ok(sb.dns.rules.some((r: any) => r.rule_set === "geosite-ads" && r.action === "reject"));

  // 白名单外规则文件必须返回 404（防开放代理）
  const env = makeEnv();
  assert.equal((await req(env, "/rules/meta/geosite/not-allowed.mrs")).status, 404);
  assert.equal((await req(env, "/rules/other/geosite/cn.mrs")).status, 404);
});

test("Combo fingerprint fallback, prefixes, sortMode, access stats, expiry, and source autoRefresh", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const token = ((await setupRes.json()) as any).token as string;

  const origUri1 = "vless://aaaa1111-1111-1111-1111-111111111111@us1.example.com:443?security=tls#US-Old";
  const origUri2 = "vless://bbbb2222-2222-2222-2222-222222222222@hk1.example.com:443?security=tls#HK-Node";
  const srcRes = await req(env, "/api/sources", {
    method: "POST",
    token,
    body: JSON.stringify({ name: "S1", type: "local", text: `${origUri1}\n${origUri2}` }),
  });
  const src = (await srcRes.json()) as any;

  // 创建组合：带前缀 + 地区排序
  const comboRes = await req(env, "/api/combos", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "Combo-Adv",
      items: [{ sourceId: src.id, uris: [origUri1, origUri2] }],
      prefixes: { [src.id]: "[主] " },
      sortMode: "region",
    }),
  });
  assert.equal(comboRes.status, 200);
  const combo = (await comboRes.json()) as any;
  assert.equal(combo.nodeCount, 2);
  assert.equal(combo.sortMode, "region");

  // 订阅源改名（URI 改变但指纹 type|server|port|uuid 不变）-> 指纹回退匹配成功，不失效
  const renamedUri1 = "vless://aaaa1111-1111-1111-1111-111111111111@us1.example.com:443?security=tls#US-Renamed";
  const putSrc = await req(env, `/api/sources/${src.id}`, {
    method: "PUT",
    token,
    body: JSON.stringify({ name: "S1", type: "local", text: `${renamedUri1}\n${origUri2}` }),
  });
  assert.equal(putSrc.status, 200);

  const subRes = await req(env, `/sub/${combo.id}?target=singbox`);
  assert.equal(subRes.status, 200);
  const sb = (await subRes.json()) as any;
  const proxyTags = sb.outbounds
    .filter((o: any) => o.type === "vless")
    .map((o: any) => o.tag);
  // 地区排序：HK 在 US 之前，且都带 [主] 前缀
  assert.deepEqual(proxyTags, ["[主] HK-Node", "[主] US-Renamed"]);

  // 访问统计 +1
  const combosAfter = (await (await req(env, "/api/combos", { token })).json()) as any[];
  assert.equal(combosAfter[0].accessCount, 1);
  assert.equal(combosAfter[0].missingCount, 0);
  assert.ok(combosAfter[0].lastAccessedAt > 0);

  // 设置过期时间在过去 -> 访问返回 404
  await req(env, `/api/combos/${combo.id}`, {
    method: "PUT",
    token,
    body: JSON.stringify({
      name: "Combo-Adv",
      items: [{ sourceId: src.id, uris: [renamedUri1] }],
      expiresAt: Date.now() - 60_000,
    }),
  });
  assert.equal((await req(env, `/sub/${combo.id}?target=base64`)).status, 404);

  // autoRefresh 开关
  const arRes = await req(env, `/api/sources/${src.id}/auto-refresh`, {
    method: "POST",
    token,
    body: JSON.stringify({ autoRefresh: false }),
  });
  assert.equal(arRes.status, 200);
  assert.equal(((await arRes.json()) as any).autoRefresh, false);
});

test("D1 schema upgrades cleanly from v1 to v2 and drops duplicate idx_combo_items_combo", async () => {
  const { ensureSchema } = await import("../src/db");
  const env = makeEnv();
  // 模拟 v1 数据库（缺少 v2 新列且存在重复索引 idx_combo_items_combo）
  env.rawDb.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('schema_version', '1');
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL, iterations INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE sources (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, url TEXT, node_count INTEGER NOT NULL DEFAULT 0, last_error TEXT, last_fetched_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE nodes (source_id TEXT NOT NULL, uri TEXT NOT NULL, node_id TEXT NOT NULL, position INTEGER NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, server TEXT NOT NULL, port INTEGER NOT NULL, node_json TEXT NOT NULL, PRIMARY KEY (source_id, uri));
    CREATE TABLE combos (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, dedupe INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, node_count INTEGER NOT NULL DEFAULT 0, missing_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE combo_items (combo_id TEXT NOT NULL, group_pos INTEGER NOT NULL, source_id TEXT NOT NULL, uri TEXT NOT NULL, uri_pos INTEGER NOT NULL, PRIMARY KEY (combo_id, group_pos, uri_pos));
    CREATE INDEX idx_combo_items_combo ON combo_items(combo_id, group_pos, uri_pos);
    CREATE TABLE combo_rules (combo_id TEXT NOT NULL, position INTEGER NOT NULL, source_id TEXT NOT NULL, include TEXT, exclude TEXT, types TEXT, PRIMARY KEY (combo_id, position));
    CREATE TABLE rate_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
    CREATE TABLE legacy_subs (id TEXT PRIMARY KEY, nodes_json TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);

  await ensureSchema(env);
  const ver = await env.SUBS.prepare("SELECT value FROM meta WHERE key = 'schema_version'").first<{ value: string }>();
  assert.equal(ver?.value, "3");
  const dupIdx = await env.SUBS.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_combo_items_combo'"
  ).first<{ name: string }>();
  assert.equal(dupIdx, null);
  const legacyTbl = await env.SUBS.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'legacy_subs'"
  ).first<{ name: string }>();
  assert.equal(legacyTbl, null);
  const logsTbl = await env.SUBS.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'access_logs'"
  ).first<{ name: string }>();
  assert.ok(logsTbl);
  const srcCols = await env.SUBS.prepare("PRAGMA table_info(sources)").all<{ name: string }>();
  assert.ok(srcCols.results.some((c) => c.name === "auto_refresh"));
  assert.ok(srcCols.results.some((c) => c.name === "fail_count"));
  assert.ok(srcCols.results.some((c) => c.name === "userinfo"));
  const comboCols = await env.SUBS.prepare("PRAGMA table_info(combos)").all<{ name: string }>();
  assert.ok(comboCols.results.some((c) => c.name === "prefixes_json"));
  assert.ok(comboCols.results.some((c) => c.name === "rename_rules_json"));
  assert.ok(comboCols.results.some((c) => c.name === "filter_info_nodes"));
  assert.ok(comboCols.results.some((c) => c.name === "custom_rules"));
  assert.ok(comboCols.results.some((c) => c.name === "access_count"));
  assert.ok(comboCols.results.some((c) => c.name === "expires_at"));
});

test("Surge config and sing-box JSON outbounds import cleanly", async () => {
  const surge = `
[General]
loglevel = notify

[Proxy]
HK-Snell = snell, hk.example.com, 8443, psk=mypsk, version=4, obfs=http, obfs-host=bing.com, reuse=true
SG-SS = ss, sg.example.com, 8388, encrypt-method=aes-256-gcm, password=pw123
JP-Trojan = trojan, jp.example.com, 443, password=tpw, sni=jp.example.com, ws=true, ws-path=/ws, ws-headers=Host:jp.cdn.com
US-Hy2 = hysteria2, us.example.com, 443, password=hpw, sni=us.example.com, download-bandwidth=200, port-hopping=20000-30000
`;
  const surgeRes = parseContent(surge);
  assert.equal(surgeRes.errors.length, 0);
  assert.equal(surgeRes.nodes.length, 4);
  assert.equal(surgeRes.nodes[0].type, "snell");
  assert.equal(surgeRes.nodes[0].snellVersion, 4);
  assert.equal(surgeRes.nodes[0].snellObfsHost, "bing.com");
  assert.equal(surgeRes.nodes[1].type, "ss");
  assert.equal(surgeRes.nodes[2].type, "trojan");
  assert.equal(surgeRes.nodes[2].wsHost, "jp.cdn.com");
  assert.equal(surgeRes.nodes[3].type, "hysteria2");
  assert.equal(surgeRes.nodes[3].ports, "20000-30000");

  const sbJson = JSON.stringify({
    outbounds: [
      { type: "direct", tag: "direct" },
      { type: "selector", tag: "proxy", outbounds: ["HK-VLESS"] },
      {
        type: "vless",
        tag: "HK-VLESS",
        server: "hk.sb.example.com",
        server_port: 443,
        uuid: "11111111-1111-1111-1111-111111111111",
        flow: "xtls-rprx-vision",
        tls: { enabled: true, server_name: "www.apple.com", reality: { enabled: true, public_key: "PUBKEY", short_id: "01ab" } },
      },
      {
        type: "snell",
        tag: "JP-Snell6",
        server: "jp.sb.example.com",
        server_port: 9443,
        version: 6,
        psk: "snell6psk",
        mode: "default",
      },
    ],
  });
  const sbRes = parseContent(sbJson);
  assert.equal(sbRes.errors.length, 0);
  assert.equal(sbRes.nodes.length, 2);
  assert.equal(sbRes.nodes[0].type, "vless");
  assert.equal(sbRes.nodes[0].realityPublicKey, "PUBKEY");
  assert.equal(sbRes.nodes[1].type, "snell");
  assert.equal(sbRes.nodes[1].snellVersion, 6);
  assert.equal(sbRes.nodes[1].snellMode, "default");
});

test("filterInfoNodes, renameRules, customRules, singbox-outbounds, headers, Karing UA, and access logs work", async () => {
  const env = makeEnv();
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const token = ((await setupRes.json()) as any).token as string;

  // 模拟带 Subscription-Userinfo 响应头的在线订阅
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      [
        "trojan://pw1@hk.example.com:443?sni=hk.example.com#HK-01-倍1",
        "trojan://pw2@us.example.com:443?sni=us.example.com#US-01",
        "trojan://pw3@info.example.com:443?sni=info.example.com#剩余流量：99GB",
      ].join("\n"),
      {
        status: 200,
        headers: {
          "content-type": "text/plain",
          "subscription-userinfo": "upload=1024; download=2048; total=1048576; expire=1900000000",
        },
      }
    )) as typeof fetch;

  let src: any;
  try {
    const sr = await req(env, "/api/sources", {
      method: "POST",
      token,
      body: JSON.stringify({ name: "Online-UI", type: "online", url: "https://provider.example.com/sub" }),
    });
    assert.equal(sr.status, 200);
    src = await sr.json();
    assert.equal(src.userinfo, "upload=1024; download=2048; total=1048576; expire=1900000000");
  } finally {
    globalThis.fetch = origFetch;
  }

  const cr = await req(env, "/api/combos", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: "我的组合",
      rules: [{ sourceId: src.id }],
      filterInfoNodes: true,
      renameRules: [
        { find: "-倍1", replace: "", regex: false },
        { find: "^US-", replace: "美国-", regex: true },
        { find: "(a+)+$", replace: "bad", regex: true }, // 危险正则应被安全忽略
      ],
      customRules: "DOMAIN-SUFFIX,internal.corp,DIRECT\nIP-CIDR,1.2.3.4/32,REJECT,no-resolve",
    }),
  });
  assert.equal(cr.status, 200);
  const combo = (await cr.json()) as any;
  assert.equal(combo.nodeCount, 2); // 伪节点已过滤
  assert.equal(combo.renameRules.length, 2); // 危险正则已剔除
  assert.match(combo.links.singboxOutbounds, /target=singbox-outbounds$/);

  // Karing UA 自动识别为 Clash，带中文名响应头与流量信息头
  const karingRes = await req(env, `/sub/${combo.id}`, {
    headers: { "user-agent": "Karing/1.1.0" },
  });
  assert.equal(karingRes.status, 200);
  assert.match(karingRes.headers.get("content-type") || "", /yaml/);
  assert.match(karingRes.headers.get("profile-title") || "", /^base64:/);
  assert.match(karingRes.headers.get("content-disposition") || "", /filename\*=UTF-8''/);
  assert.equal(
    karingRes.headers.get("subscription-userinfo"),
    "upload=1024; download=2048; total=1048576; expire=1900000000"
  );
  const karingBody = await karingRes.text();
  assert.match(karingBody, /HK-01/);
  assert.match(karingBody, /美国-01/);
  assert.doesNotMatch(karingBody, /剩余流量/);
  assert.match(karingBody, /DOMAIN-SUFFIX,internal\.corp,DIRECT/);

  // ?rules=lite / ?mirror=self / ?groups=region / ?adblock=1 端到端路由断言
  const clashAdvRes = await req(
    env,
    `/sub/${combo.id}?target=clash&mirror=self&groups=region&adblock=1`
  );
  assert.equal(clashAdvRes.status, 200);
  const clashAdv = await clashAdvRes.text();
  assert.match(clashAdv, /\/rules\/meta\/geosite\/category-ads-all\.mrs/);
  assert.match(clashAdv, /🇭🇰 香港/);
  assert.match(clashAdv, /🇺🇸 美国/);

  const clashLiteRes = await req(env, `/sub/${combo.id}?target=clash&rules=lite`);
  assert.equal(clashLiteRes.status, 200);
  assert.doesNotMatch(await clashLiteRes.text(), /rule-providers:/);

  // sing-box 纯 outbounds 模式
  const sbOutRes = await req(env, `/sub/${combo.id}?target=singbox-outbounds`);
  assert.equal(sbOutRes.status, 200);
  const sbOut = (await sbOutRes.json()) as any;
  assert.ok(Array.isArray(sbOut.outbounds));
  assert.equal(sbOut.outbounds.length, 2);
  assert.equal(sbOut.route, undefined);

  // sing-box 自定义规则注入
  const sbFullRes = await req(env, `/sub/${combo.id}?target=singbox&tun=0&rules=lite`);
  assert.equal(sbFullRes.status, 200);
  const sbFull = (await sbFullRes.json()) as any;
  assert.ok(
    sbFull.route.rules.some(
      (r: any) => Array.isArray(r.domain_suffix) && r.domain_suffix.includes("internal.corp") && r.outbound === "direct"
    )
  );
  assert.ok(
    sbFull.route.rules.some(
      (r: any) => Array.isArray(r.ip_cidr) && r.ip_cidr.includes("1.2.3.4/32") && r.action === "reject"
    )
  );

  // 访问日志查询
  const logsRes = await req(env, `/api/combos/${combo.id}/logs`, { token });
  assert.equal(logsRes.status, 200);
  const logs = (await logsRes.json()) as any[];
  assert.ok(logs.length >= 4);
  assert.ok(logs.some((l) => l.target === "clash" && String(l.userAgent).includes("Karing")));
  assert.ok(logs.some((l) => l.target === "singbox-outbounds"));
});
