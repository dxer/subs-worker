import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index";
import { parseContent, b64encode } from "../src/parse";
import { buildClash, buildClashProvider, buildSingbox, buildBase64 } from "../src/generate";
import { validateRemoteUrl, HttpError } from "../src/security";
import type { Env } from "../src/types";

class MemoryKV {
  private map = new Map<string, string>();
  public listCalls = 0;

  async get(key: string): Promise<string | null> {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  async put(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
  async list(opts?: { prefix?: string }): Promise<{ keys: { name: string }[] }> {
    this.listCalls++;
    const prefix = opts?.prefix || "";
    const keys: { name: string }[] = [];
    for (const k of this.map.keys()) {
      if (k.startsWith(prefix)) keys.push({ name: k });
    }
    return { keys };
  }
}

function makeEnv(extra: Partial<Env> = {}): Env & { kv: MemoryKV } {
  const kv = new MemoryKV();
  return {
    SUBS: kv as unknown as KVNamespace,
    kv,
    ...extra,
  };
}

async function req(
  env: Env,
  path: string,
  init: RequestInit & { cookie?: string; token?: string } = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  headers.set("cf-connecting-ip", headers.get("cf-connecting-ip") || "198.51.100.10");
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
  // udp: true 仅出现在 vmess/vless/trojan/ss 上，共 4 次
  const udpMatches = clash.match(/udp: true/g) || [];
  assert.equal(udpMatches.length, 4);

  const provider = buildClashProvider(nodes);
  assert.ok(provider.startsWith("proxies:\n"));
  assert.ok(!provider.includes("mixed-port:"));
  assert.ok(!provider.includes("proxy-groups:"));
  assert.ok(!provider.includes("rules:"));

  const sb = JSON.parse(buildSingbox(nodes));
  assert.equal(sb.outbounds.length, 9); // 7 proxies + selector + direct
  assert.equal(sb.outbounds[4].type, "hysteria2");
  assert.equal(sb.outbounds[5].type, "tuic");
  assert.equal(sb.outbounds[6].type, "anytls");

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

  // 删除全部订阅后，idx:sources 保持已初始化空数组，不再触发 KV.list()
  await req(env, `/api/sources/${s1.id}`, { method: "DELETE", token });
  const listCallsBefore = env.kv.listCalls;
  res = await req(env, "/api/sources", { token });
  assert.deepEqual(await res.json(), []);
  assert.equal(env.kv.listCalls, listCallsBefore);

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
  const brokenKv = {
    get: async () => {
      throw new Error("secret internal kv stack info");
    },
  } as unknown as KVNamespace;
  const errRes = await worker.fetch(new Request("https://subs.example.com/api/session"), {
    SUBS: brokenKv,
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
