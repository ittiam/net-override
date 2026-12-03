// homeport · Clash Verge Rev / Mihomo Party / Sparkle JavaScript 覆写
//
// 三类流量：
//   - AI 服务与 Google 服务走 AI与Google家宽
//   - 国内网站、局域网走 国内直连
//   - 其他网站走 Proxy
//
// 家宽链路：本机 → Proxy 中选择的机场节点 → 🏠住宅出口-勿选 → 目标站点。
// 订阅只提供 proxy-providers、没有内联 proxies 时，Proxy 会通过 use 绑定 provider。
// 固定直连住宅代理：把 FORCE_RELAY 改成 "DIRECT"；固定某个节点：填写节点名。
//

const HOME = {
  server: "p.webshare.io",
  port: 80,
  username: "",
  password: "",
};

const EXIT = "🏠住宅出口-勿选";
const HOME_GROUP = "AI与Google";
const PROXY_GROUP = "Proxy";
const DIRECT_GROUP = "国内直连";
const FORCE_RELAY = ""; // 留空 = 走 Proxy；填 "DIRECT" 或节点名 = 固定跳板

const PROXY_INFO_NAME_PATTERNS = [
  /^剩余流量/,
  /^距离下次重置/,
  /^套餐到期/,
  /^到期时间/,
  /^过期时间/,
  /^永久官网/,
  /^官网[:：]/,
];

const extraWhitelistRules = [];

function uniqueNames(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

function getProxyNames(config) {
  if (!Array.isArray(config.proxies)) return [];

  return uniqueNames(
    config.proxies
      .map((proxy) => proxy?.name)
      .filter(
        (name) =>
          name !== EXIT &&
          name !== "DIRECT" &&
          name !== "REJECT" &&
          name !== "REJECT-DROP" &&
          !PROXY_INFO_NAME_PATTERNS.some((pattern) => pattern.test(name))
      )
  );
}

function getProviderNames(config) {
  if (!config["proxy-providers"] || typeof config["proxy-providers"] !== "object") return [];
  return Object.keys(config["proxy-providers"]);
}

function createProxyGroup(config) {
  const proxyNames = getProxyNames(config);
  const providerNames = getProviderNames(config);

  if (proxyNames.length === 0 && providerNames.length === 0) {
    throw new Error("配置文件中未找到任何代理节点或 proxy-providers");
  }

  const group = {
    name: PROXY_GROUP,
    type: "select",
  };

  if (proxyNames.length > 0) group.proxies = proxyNames;
  if (providerNames.length > 0) group.use = providerNames;

  return group;
}

function main(config, profileName) {
  if (!config || typeof config !== "object") {
    throw new Error("配置对象为空");
  }

  config.proxies = Array.isArray(config.proxies) ? config.proxies.filter((proxy) => proxy?.name !== EXIT) : [];
  const proxyGroup = createProxyGroup(config);
  const relay = FORCE_RELAY || PROXY_GROUP;

  config.proxies.push({
    name: EXIT,
    type: "socks5",
    ...HOME,
    "dialer-proxy": relay,
  });

  const rules = [
    "IP-CIDR6,2607:6bc0::/48,REJECT,no-resolve",
    "IP-CIDR6,2607:6bc0:11::/48,REJECT,no-resolve",
    `GEOSITE,jetbrains-ai,${HOME_GROUP}`,
    `GEOSITE,category-ai-!cn,${HOME_GROUP}`,
    `GEOSITE,category-ai-chat-!cn,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,meta.ai,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,openai.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,chatgpt.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,oaistatic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,oaiusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,sora.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,anthropic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claude.ai,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claude.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,clau.de,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claudeusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,claudemcpcontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,modelcontextprotocol.io,${HOME_GROUP}`,
    `DOMAIN-KEYWORD,anthropic,${HOME_GROUP}`,
    `DOMAIN-KEYWORD,claude,${HOME_GROUP}`,
    `IP-CIDR,160.79.104.0/21,${HOME_GROUP},no-resolve`,
    `IP-ASN,399358,${HOME_GROUP},no-resolve`,
    `GEOSITE,google,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,google.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,googleapis.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,gstatic.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,googleusercontent.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,gmail.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,recaptcha.net,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripe.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripe.network,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,stripecdn.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,withpersona.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,siftscience.com,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,segment.io,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,intercom.io,${HOME_GROUP}`,
    `DOMAIN-SUFFIX,intercomcdn.com,${HOME_GROUP}`,
    ...extraWhitelistRules.map((rule) => `${rule},${DIRECT_GROUP}`),
    `GEOSITE,private,${DIRECT_GROUP}`,
    `GEOIP,private,${DIRECT_GROUP},no-resolve`,
    `GEOSITE,category-collaborate-cn,${DIRECT_GROUP}`,
    `GEOSITE,category-remote-control,${DIRECT_GROUP}`,
    `GEOSITE,apple@cn,${DIRECT_GROUP}`,
    `GEOSITE,microsoft@cn,${DIRECT_GROUP}`,
    `GEOSITE,steam@cn,${DIRECT_GROUP}`,
    `GEOSITE,category-games@cn,${DIRECT_GROUP}`,
    `GEOSITE,cn,${DIRECT_GROUP}`,
    `GEOIP,CN,${DIRECT_GROUP},no-resolve`,
    `MATCH,${PROXY_GROUP}`,
  ];

  config.mode = "rule";
  config["proxy-groups"] = [
    proxyGroup,
    {
      name: HOME_GROUP,
      type: "select",
      proxies: [EXIT],
    },
    {
      name: DIRECT_GROUP,
      type: "select",
      proxies: ["DIRECT"],
    },
  ];
  delete config["rule-providers"];
  config.rules = rules;
  return config;
}
