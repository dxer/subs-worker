export type ProxyType =
  | "vmess"
  | "vless"
  | "trojan"
  | "ss"
  | "hysteria2"
  | "tuic"
  | "anytls"
  | "trusttunnel"
  | "snell";

/**
 * 归一化后的节点。所有字段均可跨协议复用，
 * 生成 Clash / sing-box / base64 时按需取用。
 */
export interface ProxyNode {
  id: string; // 稳定的短 hash，用于前端去重/勾选
  type: ProxyType;
  name: string;
  uri: string; // 原始链接，用于 base64 输出
  server: string;
  port: number;

  // 凭据
  uuid?: string;
  alterId?: number;
  security?: string; // vmess 加密方式
  flow?: string; // vless flow
  password?: string; // trojan / ss
  method?: string; // ss 加密方式

  // 传输层
  network?: string; // tcp | ws | grpc | h2 | httpupgrade | xhttp
  wsPath?: string;
  wsHost?: string;
  wsMaxEarlyData?: number;
  wsEarlyDataHeaderName?: string;
  grpcServiceName?: string;
  httpPath?: string;
  httpHost?: string;
  xhttpPath?: string;
  xhttpHost?: string;
  xhttpMode?: string;
  xhttpHeaders?: Record<string, string>;
  xhttpNoGrpcHeader?: boolean;
  xhttpExtra?: string; // JSON string of extra xhttp options

  // TLS
  tls?: boolean;
  sni?: string;
  alpn?: string[];
  fingerprint?: string;
  allowInsecure?: boolean;

  // REALITY
  realityPublicKey?: string;
  realityShortId?: string;

  // ss 插件，原始字符串，如 "obfs-local;obfs=http;obfs-host=x" 或 "shadow-tls;host=x;password=y;version=3"
  plugin?: string;

  // Hysteria2
  obfs?: string;
  obfsPassword?: string;
  up?: string;
  down?: string;
  certPin?: string; // pinSHA256
  ports?: string; // 端口跳跃范围，如 "20000-50000" 或 "443,5000-6000"
  hopInterval?: string; // 跳跃间隔（秒或区间，如 "30" 或 "15-30"）

  // TUIC
  congestionControl?: string;
  udpRelayMode?: string;
  disableSni?: boolean;
  reduceRtt?: boolean;

  // TrustTunnel
  username?: string;
  quic?: boolean;
  bbrProfile?: string;
  maxConnections?: number;
  minStreams?: number;
  maxStreams?: number;

  // Snell
  psk?: string;
  snellVersion?: number;
  reuse?: boolean;
  snellObfsMode?: string;
  snellObfsHost?: string;
  snellObfsPassword?: string;
  snellObfsVersion?: number;
  snellObfsAlpn?: string[];
  snellMode?: string; // v6 sing-box traffic shaping mode
}

export interface RenameRule {
  find: string;
  replace: string;
  regex?: boolean;
}

export interface AccessLogEntry {
  id: number;
  comboId: string;
  target: string;
  userAgent?: string;
  ip?: string;
  status: number;
  createdAt: number;
}

export type SourceType = "local" | "online";

/** 订阅源：本地录入的节点，或在线订阅（缓存其节点）。 */
export interface SourceRecord {
  id: string;
  userId?: number;
  name: string;
  type: SourceType;
  url?: string;
  nodes: ProxyNode[];
  createdAt: number;
  updatedAt: number;
  lastFetchedAt?: number;
  lastError?: string;
  autoRefresh?: boolean;
  failCount?: number;
  userinfo?: string;
}

/** 订阅源列表摘要（不含节点明细，节点按需拉取）。 */
export interface SourceSummary {
  id: string;
  name: string;
  type: SourceType;
  url?: string;
  nodeCount: number;
  createdAt: number;
  updatedAt: number;
  lastFetchedAt?: number;
  lastError?: string;
  autoRefresh?: boolean;
  failCount?: number;
  userinfo?: string;
}

/** 组合订阅中的一项：某个订阅源里选中的节点链接。 */
export interface ComboItem {
  sourceId: string;
  uris: string[];
}

/** 动态筛选规则：按订阅源、协议与关键词自动匹配节点。 */
export interface ComboRule {
  sourceId: string; // "*" 表示全部订阅源，或指定某个 sourceId
  include?: string; // 以 "|" 分隔的包含关键词（不区分大小写）
  exclude?: string; // 以 "|" 分隔的排除关键词（不区分大小写）
  types?: ProxyType[];
}

export type ComboSortMode = "manual" | "region" | "name";

/** 组合订阅：由多个订阅源的部分节点或动态规则组成，对外提供访问链接。 */
export interface ComboRecord {
  id: string;
  userId?: number;
  name: string;
  items: ComboItem[];
  rules?: ComboRule[];
  dedupe?: boolean;
  enabled?: boolean;
  nodeCount?: number;
  missingCount?: number;
  prefixes?: Record<string, string>;
  renameRules?: RenameRule[];
  filterInfoNodes?: boolean;
  customRules?: string;
  sortMode?: ComboSortMode;
  accessCount?: number;
  lastAccessedAt?: number;
  expiresAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface BackupPayload {
  version: number;
  exportedAt: number;
  sources: SourceRecord[];
  combos: ComboRecord[];
}

export interface Env {
  SUBS: D1Database;
  SETUP_TOKEN?: string;
}
