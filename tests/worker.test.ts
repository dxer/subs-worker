import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index";
import { parseContent, b64encode } from "../src/parse";
import { buildClash, buildClashProvider, buildSingbox, buildBase64 } from "../src/generate";
import { validateRemoteUrl, HttpError } from "../src/security";
import { resetSchemaCacheForTests } from "../src/db";
import type { Env } from "../src/types";
import { SqliteD1 } from "./d1-shim";

class LocalKV {
  public map = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  async put(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async list(opts?: { prefix?: string; cursor?: string }): Promise<{
    keys: { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }> {
    const prefix = opts?.prefix || "";
    const keys: { name: string }[] = [];
    for (const k of Array.from(this.map.keys()).sort()) {
      if (k.startsWith(prefix)) keys.push({ name: k });
    }
    return { keys, list_complete: true };
  }
}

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
  assert.match(clash, /\ndns:\n/);
  assert.match(clash, /proxy-server-nameserver:/);
  assert.match(clash, /🚀 节点选择/);
  assert.match(clash, /♻️ 自动选择/);
  assert.match(clash, /🤖 AI服务/);
  assert.match(clash, /🎯 全球直连/);
  assert.match(clash, /🐟 漏网之鱼/);
  assert.match(clash, /IP-CIDR,192\.168\.0\.0\/16,🎯 全球直连,no-resolve/);
  assert.match(clash, /DOMAIN-SUFFIX,openai\.com,🤖 AI服务/);
  assert.match(clash, /DOMAIN-SUFFIX,cn,🎯 全球直连/);
  assert.match(clash, /GEOIP,CN,🎯 全球直连/);
  assert.match(clash, /MATCH,🐟 漏网之鱼/);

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
  assert.equal(sb.route.default_domain_resolver, "dns_local");
  assert.equal(sb.route.rules[0].action, "sniff");
  assert.equal(sb.route.rules[1].action, "hijack-dns");
  assert.equal(sb.route.rules[2].ip_is_private, true);
  assert.equal(sb.inbounds.length, 2);
  assert.equal(sb.inbounds[0].type, "tun");
  assert.deepEqual(sb.inbounds[0].address, ["172.19.0.1/30", "fdfe:dcba:9876::1/126"]);

  const sbNoTun = JSON.parse(buildSingbox(nodes, { tun: false }));
  assert.equal(sbNoTun.inbounds.length, 1);
  assert.equal(sbNoTun.inbounds[0].type, "mixed");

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

  // 连续错误登录触发 KV 限流 (10 次后第 11 次返回 429)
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

test("Legacy KV migration endpoint imports sources, combos and sub links idempotently", async () => {
  const kv = new LocalKV();
  const allNodes = parseContent(SAMPLE_URIS.join("\n")).nodes;
  const now = Date.now() - 10_000;
  kv.map.set(
    "src:s1",
    JSON.stringify({
      id: "s1",
      name: "Old Source",
      type: "local",
      nodes: allNodes,
      createdAt: now,
      updatedAt: now,
    })
  );
  kv.map.set(
    "combo:c1",
    JSON.stringify({
      id: "c1",
      name: "Old Combo",
      items: [{ sourceId: "s1", uris: [SAMPLE_URIS[0], SAMPLE_URIS[2]] }],
      dedupe: false,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    })
  );
  const legacyNode = parseContent(SAMPLE_URIS[3]).nodes;
  kv.map.set(
    "sub:legacy1",
    JSON.stringify({ id: "legacy1", name: "legacy", createdAt: now, nodes: legacyNode })
  );
  kv.map.set(
    "auth:credentials",
    JSON.stringify({ username: "old", salt: "s", hash: "h", iterations: 100000, createdAt: now })
  );

  const env = makeEnv({ LEGACY_KV: kv as unknown as KVNamespace });
  const setupRes = await req(env, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const token = ((await setupRes.json()) as any).token as string;

  // 迁移前旧 /sub 链接仍可通过 LEGACY_KV 回退读取
  assert.equal((await req(env, "/sub/legacy1?target=base64")).status, 200);

  const mig = await req(env, "/api/migrate-kv", { method: "POST", token });
  assert.equal(mig.status, 200);
  const migJson = (await mig.json()) as any;
  assert.equal(migJson.ok, true);
  assert.equal(migJson.sources, 1);
  assert.equal(migJson.combos, 1);
  assert.equal(migJson.legacySubs, 1);
  assert.equal(migJson.credentialsSkipped, true);

  const sourcesRes = await req(env, "/api/sources", { token });
  const sources = (await sourcesRes.json()) as any[];
  assert.equal(sources.length, 1);
  assert.equal(sources[0].id, "s1");
  assert.equal(sources[0].name, "Old Source");
  assert.equal(sources[0].nodeCount, 7);

  const sourceDetailRes = await req(env, "/api/sources/s1", { token });
  assert.equal(((await sourceDetailRes.json()) as any).nodes.length, 7);

  const combosRes = await req(env, "/api/combos", { token });
  const combos = (await combosRes.json()) as any[];
  assert.equal(combos.length, 1);
  assert.equal(combos[0].id, "c1");
  assert.equal(combos[0].nodeCount, 2);
  assert.equal((await req(env, "/sub/c1?target=clash-provider")).status, 200);
  assert.equal((await req(env, "/sub/legacy1?target=base64")).status, 200);

  // 重复迁移幂等，不产生重复记录 / 冲突
  const again = await req(env, "/api/migrate-kv", { method: "POST", token });
  assert.equal(again.status, 200);
  assert.equal(((await (await req(env, "/api/sources", { token })).json()) as any[]).length, 1);
  assert.equal(((await (await req(env, "/api/combos", { token })).json()) as any[]).length, 1);

  // 未绑定 LEGACY_KV 时明确报错
  const noKvEnv = makeEnv();
  const ns = await req(noKvEnv, "/api/setup", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "password123" }),
  });
  const nsToken = ((await ns.json()) as any).token as string;
  const bad = await req(noKvEnv, "/api/migrate-kv", { method: "POST", token: nsToken });
  assert.equal(bad.status, 400);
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
