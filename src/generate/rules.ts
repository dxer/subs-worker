export type RulesMode = "full" | "lite";
export type RulesMirror = "jsdelivr" | "ghfast" | "self";
export type GroupsMode = "default" | "region";

export interface ClashOptions {
  rules?: RulesMode;
  mirror?: RulesMirror;
  origin?: string;
  groups?: GroupsMode;
  adblock?: boolean;
  customRules?: string[];
}

export interface SingboxOptions {
  tun?: boolean;
  rules?: RulesMode;
  mirror?: RulesMirror;
  origin?: string;
  adblock?: boolean;
  customRules?: string[];
}

export const ALLOWED_RULE_FILES = new Set<string>([
  "geosite/private.mrs",
  "geoip/private.mrs",
  "geosite/category-ai-!cn.mrs",
  "geosite/geolocation-!cn.mrs",
  "geosite/cn.mrs",
  "geoip/cn.mrs",
  "geosite/category-ads-all.mrs",
  "geosite/private.srs",
  "geoip/private.srs",
  "geosite/category-ai-!cn.srs",
  "geosite/geolocation-!cn.srs",
  "geosite/cn.srs",
  "geoip/cn.srs",
  "geosite/category-ads-all.srs",
]);

const RULES_MIRROR_DOMAINS = ["testingcf.jsdelivr.net", "ghfast.top"];

export function mirrorDirectDomains(mirror: RulesMirror, origin?: string): string[] {
  const domains = [...RULES_MIRROR_DOMAINS];
  if (mirror === "self" && origin) {
    try {
      const host = new URL(origin).hostname;
      if (host && !domains.includes(host)) domains.push(host);
    } catch {
      /* ignore invalid origin */
    }
  }
  return domains;
}

export function clashRuleUrl(mirror: RulesMirror, relPath: string, origin?: string): string {
  if (mirror === "self" && origin) {
    return `${origin}/rules/meta/${relPath}`;
  }
  if (mirror === "ghfast") {
    return `https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/${relPath}`;
  }
  return `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/${relPath}`;
}

export function singboxRuleUrl(mirror: RulesMirror, relPath: string, origin?: string): string {
  if (mirror === "self" && origin) {
    return `${origin}/rules/sing/${relPath}`;
  }
  if (mirror === "ghfast") {
    return `https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/sing/geo/${relPath}`;
  }
  return `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/${relPath}`;
}

export const CLASH_TEST_URL = "https://www.gstatic.com/generate_204";
export const CLASH_CN_DOH = ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"];
export const CLASH_PROXY_DOH = ["https://1.1.1.1/dns-query", "https://dns.google/dns-query"];

export const CLASH_PRIVATE_RULES = [
  "DOMAIN-SUFFIX,local,🎯 全球直连",
  "DOMAIN-SUFFIX,lan,🎯 全球直连",
  "DOMAIN-SUFFIX,localhost,🎯 全球直连",
  "IP-CIDR,127.0.0.0/8,🎯 全球直连,no-resolve",
  "IP-CIDR,10.0.0.0/8,🎯 全球直连,no-resolve",
  "IP-CIDR,172.16.0.0/12,🎯 全球直连,no-resolve",
  "IP-CIDR,192.168.0.0/16,🎯 全球直连,no-resolve",
  "IP-CIDR,100.64.0.0/10,🎯 全球直连,no-resolve",
  "IP-CIDR,169.254.0.0/16,🎯 全球直连,no-resolve",
  "IP-CIDR,224.0.0.0/4,🎯 全球直连,no-resolve",
  "IP-CIDR6,::1/128,🎯 全球直连,no-resolve",
  "IP-CIDR6,fc00::/7,🎯 全球直连,no-resolve",
  "IP-CIDR6,fe80::/10,🎯 全球直连,no-resolve",
];

export const CLASH_AI_DOMAINS = [
  "openai.com",
  "chatgpt.com",
  "oaistatic.com",
  "oaiusercontent.com",
  "auth0.com",
  "anthropic.com",
  "claude.ai",
  "gemini.google.com",
  "bard.google.com",
  "generativelanguage.googleapis.com",
  "aistudio.google.com",
  "ai.google.dev",
  "perplexity.ai",
  "x.ai",
  "grok.com",
  "copilot.microsoft.com",
  "cursor.sh",
  "cursor.com",
];

export const CLASH_PROXY_DOMAINS = [
  "google.com",
  "google.com.hk",
  "googleapis.com",
  "gstatic.com",
  "googleusercontent.com",
  "youtube.com",
  "ytimg.com",
  "googlevideo.com",
  "youtu.be",
  "github.com",
  "githubusercontent.com",
  "githubassets.com",
  "github.io",
  "x.com",
  "twitter.com",
  "twimg.com",
  "t.co",
  "telegram.org",
  "t.me",
  "tdesktop.com",
  "discord.com",
  "discordapp.com",
  "discordapp.net",
  "discord.gg",
  "reddit.com",
  "redd.it",
  "wikipedia.org",
  "wikimedia.org",
  "netflix.com",
  "nflxvideo.net",
  "nflximg.net",
  "spotify.com",
  "twitch.tv",
  "cloudflare.com",
  "workers.dev",
  "pages.dev",
  "v2ex.com",
  "medium.com",
  "docker.com",
  "ghcr.io",
  "npmjs.org",
  "pypi.org",
];

export const CLASH_TELEGRAM_CIDRS = [
  "IP-CIDR,91.108.4.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.8.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.12.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.16.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,91.108.56.0/22,🚀 节点选择,no-resolve",
  "IP-CIDR,149.154.160.0/20,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:67c:4e8::/48,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:b28:f23d::/48,🚀 节点选择,no-resolve",
  "IP-CIDR6,2001:b28:f23f::/48,🚀 节点选择,no-resolve",
];

export const CLASH_CN_DOMAINS = [
  "cn",
  "qq.com",
  "weixin.qq.com",
  "wechat.com",
  "tenpay.com",
  "qpic.cn",
  "gtimg.com",
  "taobao.com",
  "tmall.com",
  "alipay.com",
  "alipayobjects.com",
  "alicdn.com",
  "aliyun.com",
  "jd.com",
  "360buyimg.com",
  "baidu.com",
  "bdstatic.com",
  "bcebos.com",
  "bilibili.com",
  "bilivideo.com",
  "hdslb.com",
  "zhihu.com",
  "zhimg.com",
  "163.com",
  "126.com",
  "netease.com",
  "douyin.com",
  "iesdouyin.com",
  "bytedance.com",
  "toutiao.com",
  "weibo.com",
  "sina.com.cn",
  "meituan.com",
  "dianping.com",
  "xiaomi.com",
  "mi.com",
  "miui.com",
  "huawei.com",
  "dbankcdn.com",
  "pinduoduo.com",
  "yangkeduo.com",
  "ctrip.com",
  "12306.cn",
  "wps.com",
  "dingtalk.com",
  "feishu.cn",
  "gitee.com",
  "csdn.net",
  "apple.com",
  "icloud.com",
  "cdn-apple.com",
  "mzstatic.com",
  "steamcontent.com",
  "steamstatic.com",
  "quark.cn",
];

export const SB_LOCAL_DOMAINS = ["local", "lan", "localhost"];
export const SB_TELEGRAM_CIDRS = [
  "91.108.4.0/22",
  "91.108.8.0/22",
  "91.108.12.0/22",
  "91.108.16.0/22",
  "91.108.56.0/22",
  "149.154.160.0/20",
  "2001:67c:4e8::/48",
  "2001:b28:f23d::/48",
  "2001:b28:f23f::/48",
];
